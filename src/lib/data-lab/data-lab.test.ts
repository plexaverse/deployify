import { test, describe } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import Redis from 'ioredis';
import { createMysqlConnection, createPgClient } from '@/lib/db-drivers';
import { startFakePostgres } from '@/lib/testing/fake-postgres';
import { parseReadOnlySql, splitSql, SqlRefusedError, type SqlDialect } from './sql-text';
import { runMysqlReadOnly, runPostgresReadOnly } from './read-only-sql';
import { clampLimit, collectRows, watchTraffic, MAX_ROWS } from './limits';
import { parseRedisCommand, refuseRedisCommand } from './redis-command';
import { assertNoHiddenSources, checkBigQueryQuery } from './bigquery-guard';
import { applyAccessRules, rulesForRole } from './access-rules';
import { authorsOf } from './approved-query';
import type { StorageConfig, StorageRbacRule } from '@/types';

const texts = (sql: string, dialect: SqlDialect) => splitSql(sql, dialect).map((s) => s.text);

describe('reading SQL text', () => {
    test('splits only where the database would', () => {
        assert.deepStrictEqual(texts(`SELECT ';' AS a; SELECT ";" ; -- x;y\nSELECT 3 /* ; /* ; */ ; */;`, 'postgres'), [`SELECT ';' AS a`, 'SELECT ";"', '-- x;y\nSELECT 3 /* ; /* ; */ ; */']);
        assert.deepStrictEqual(texts(`SELECT $a$ ; $$ ; $a$, $$;$$, E'\\';', '\\'; SELECT 2`, 'postgres'), [`SELECT $a$ ; $$ ; $a$, $$;$$, E'\\';', '\\'`, 'SELECT 2']);
        assert.deepStrictEqual(texts("SELECT 'a\\';b', \"it's;\", `x;y` # c;d\n; SELECT 5--1", 'mysql'), ["SELECT 'a\\';b', \"it's;\", `x;y` # c;d", 'SELECT 5--1']);
        assert.deepStrictEqual(texts(`SELECT """a";b""", r'\\';'; SELECT 2`, 'bigquery'), [`SELECT """a";b""", r'\\';'`, 'SELECT 2']);
        assert.deepStrictEqual(texts(' ; /* only a comment */ ; ', 'postgres'), []);
    });

    test('words in strings, names and comments are not commands', () => {
        for (const [sql, dialect] of [
            [`SELECT * FROM t WHERE action = 'delete' AND color = '#fff' AND x = 'a--b'`, 'postgres'],
            [`SELECT "update", data #>> '{set}' FROM t -- drop it`, 'postgres'],
            ['SELECT `comment` FROM t WHERE a = "it\'s; set"', 'mysql'],
            ['WITH a AS (SELECT 1) SELECT * FROM a; SHOW TABLES; EXPLAIN SELECT 1', 'mysql'],
        ] as [string, SqlDialect][]) {
            assert.doesNotThrow(() => parseReadOnlySql(sql, dialect), sql);
        }
    });

    test('refuses everything that is not a read', () => {
        for (const [sql, dialect] of [
            ['DELETE FROM t', 'postgres'],
            ['SELECT 1; DROP TABLE t', 'postgres'],
            ['WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x', 'postgres'],
            ['EXPLAIN ANALYZE UPDATE t SET a = 1', 'postgres'],
            ['COMMIT', 'postgres'],
            ["SELECT 'a' -- '\n; DELETE FROM t; --'", 'postgres'],
            ["SELECT $x$ ' $x$; DELETE FROM t; SELECT ' $x$ '", 'postgres'],
            ['SELECT pg_terminate_backend(1)', 'postgres'],
            ['SELECT "pg_terminate_backend"(1)', 'postgres'],
            ['SELECT U&"pg\\005fterminate_backend"(1)', 'postgres'],
            ["SELECT * FROM dblink_exec('x', 'y')", 'postgres'],
            ["SELECT 1 INTO  OUTFILE '/tmp/x'", 'mysql'],
            ["SELECT 1 INTO/**/OUTFILE '/tmp/x'", 'mysql'],
            ["SELECT 1 /*!50000 INTO OUTFILE '/tmp/x' */", 'mysql'],
            ['SELECT 1 /*! + 1 */', 'mysql'],
            ["SELECT LOAD_FILE('/etc/passwd')", 'mysql'],
        ] as [string, SqlDialect][]) {
            assert.throws(() => parseReadOnlySql(sql, dialect), SqlRefusedError, sql);
        }
    });

    test('stays fast on hostile input', () => {
        const started = Date.now();
        for (const piece of ["'", '"', '$', '/*', '--', ';', '$a$', "E'\\", '`']) {
            splitSql(piece.repeat(100_000), 'postgres');
            splitSql(piece.repeat(100_000), 'mysql');
        }
        assert.ok(Date.now() - started < 5000);
    });
});

describe('Postgres', () => {
    test('runs every statement alone, inside a read-only transaction, with a row limit', async () => {
        const server = await startFakePostgres(({ sql }) => sql.startsWith('FETCH') ? { columns: ['n'], rows: [['1'], ['2']] }
            : sql.startsWith('SHOW') ? { columns: ['v'], rows: [['x']] } : {});
        const client = await createPgClient(server.url);
        await client.connect();
        const sets = await runPostgresReadOnly(client, 'SELECT n FROM t WHERE a = $1 -- note', ['v1']);
        assert.deepStrictEqual(sets, [[{ n: '1' }, { n: '2' }]]);
        assert.deepStrictEqual(server.statements.map((s) => [s.protocol, s.sql, s.values]), [
            ['simple', 'BEGIN TRANSACTION READ ONLY', []],
            ['simple', 'SET LOCAL statement_timeout = 20000', []],
            ['extended', 'DECLARE dfy_c0 NO SCROLL CURSOR FOR SELECT n FROM t WHERE a = $1 -- note', ['v1']],
            ['simple', `FETCH ${MAX_ROWS} FROM dfy_c0`, []],
            ['simple', 'CLOSE dfy_c0', []],
            ['simple', 'ROLLBACK', []],
        ]);
        assert.deepStrictEqual(await runPostgresReadOnly(client, 'SELECT 1; SHOW x'), [[{ n: '1' }, { n: '2' }], [{ v: 'x' }]]);
        await client.end();
        await server.close();
    });

    test('nothing the caller wrote is ever sent over the protocol that allows several commands', async () => {
        const server = await startFakePostgres();
        const client = await createPgClient(server.url);
        await client.connect();
        await runPostgresReadOnly(client, 'SELECT 1; EXPLAIN SELECT 2; WITH a AS (SELECT 3) SELECT * FROM a; SHOW x');
        const fixed = /^(BEGIN TRANSACTION READ ONLY|SET LOCAL statement_timeout = \d+|FETCH 500 FROM dfy_c\d|CLOSE dfy_c\d|ROLLBACK)$/;
        assert.deepStrictEqual(server.statements.filter((s) => s.protocol === 'simple' && !fixed.test(s.sql)), []);
        await client.end();
        await server.close();
    });

    test('passes on the database error and still ends the transaction', async () => {
        const server = await startFakePostgres(({ sql }) => sql.startsWith('DECLARE') ? { error: 'cannot execute in a read-only transaction' } : {});
        const client = await createPgClient(server.url);
        await client.connect();
        await assert.rejects(runPostgresReadOnly(client, 'SELECT write_something()'), /read-only transaction/);
        assert.strictEqual(server.statements.at(-1)?.sql, 'ROLLBACK');
        await client.end();
        await server.close();
    });

    test('a result that is too large ends the connection', async () => {
        const wide = 'x'.repeat(100_000);
        const server = await startFakePostgres(({ sql }) => sql.startsWith('FETCH')
            ? { columns: ['n'], rows: (function* () { for (let i = 0; i < 100_000; i++) yield [wide]; })() } : {});
        const client = await createPgClient(server.url);
        await client.connect();
        const socket = (client as unknown as { connection: { stream: { bytesRead: number } } }).connection.stream;
        const stop = watchTraffic(() => socket.bytesRead, () => void client.end(), 5_000_000);
        await assert.rejects(runPostgresReadOnly(client, 'SELECT n FROM t'), /terminated|closed|ended/i);
        assert.ok(socket.bytesRead === undefined || socket.bytesRead < 2_000_000_000);
        stop();
        await server.close();
    });
});

describe('MySQL', () => {
    test('runs every statement alone, in a read-only transaction, with values filled in', async () => {
        const mysql = createRequire(import.meta.url)('mysql2') as { createServer: (h: (c: FakeMysql) => void) => { listen: (p: number, h: string, cb: () => void) => void; _server: { address: () => AddressInfo }; close: () => void } };
        interface FakeMysql {
            serverHandshake: (o: object) => void;
            on: (e: string, h: (sql: string) => void) => void;
            _resetSequenceId: () => void;
            _bumpSequenceId: (n: number) => void;
            writeOk: () => void;
            writeError: (e: object) => void;
            writeTextResult: (rows: object[], columns: object[]) => void;
        }
        const seen: string[] = [];
        const server = mysql.createServer((c) => {
            c.serverHandshake({ protocolVersion: 10, serverVersion: '8.0.0', connectionId: 1, statusFlags: 2, characterSet: 33, capabilityFlags: 0xffffff });
            c.on('error', () => { });
            const answer = (sql: string) => {
                seen.push(sql);
                c._resetSequenceId();
                c._bumpSequenceId(1);
                if (sql.includes('max_execution_time')) c.writeError({ code: 1193, message: 'Unknown system variable' });
                else if (sql.startsWith('SELECT')) c.writeTextResult([{ n: 'a' }], [{ catalog: 'def', schema: '', table: '', orgTable: '', name: 'n', orgName: 'n', characterSet: 33, columnLength: 10, columnType: 253, flags: 0, decimals: 0 }]);
                else c.writeOk();
            };
            c.on('query', answer);
            c.on('stmt_prepare', answer); // mysql2's test server reports SET this way
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
        const connection = await createMysqlConnection(`mysql://u:p@127.0.0.1:${server._server.address().port}/app?multipleStatements=true`);

        const sets = await runMysqlReadOnly(connection, 'SELECT n FROM t WHERE a = ?; SELECT n FROM u WHERE b = ?', ["it's; DROP", 2]);
        assert.deepStrictEqual(sets.map((s) => s.map((r) => ({ ...r }))), [[{ n: 'a' }], [{ n: 'a' }]]);
        assert.deepStrictEqual(seen, [
            'SET SESSION TRANSACTION READ ONLY',
            'SET SESSION max_execution_time = 20000',
            'SET SESSION sql_select_limit = 500',
            'START TRANSACTION READ ONLY',
            "SELECT n FROM t WHERE a = 'it\\'s; DROP'",
            'SELECT n FROM u WHERE b = 2',
            'ROLLBACK',
        ]);
        connection.destroy();
        server.close();
    });
});

describe('limits', () => {
    test('a row limit is always between 1 and the maximum', () => {
        assert.deepStrictEqual([0, -5, 3, '7', 1e9, NaN, undefined, 'x', Infinity].map((n) => clampLimit(n)), [10, 5, 3, 7, MAX_ROWS, 10, 10, 10, 10]);
    });

    test('stops at the row limit and refuses oversized results', async () => {
        async function* many() { for (let i = 0; ; i++) yield i; }
        assert.strictEqual((await collectRows(many(), () => 1)).length, MAX_ROWS);
        await assert.rejects(collectRows(many(), () => 10, 25), /too large/);
    });
});

describe('Redis', () => {
    const redis = new Redis({ lazyConnect: true });

    test('viewers and public widgets can only read', () => {
        for (const query of ['GET a', 'hgetall h', '{"command":"LRANGE","args":["l",0,-1]}', 'KEYS *', 'INFO']) {
            assert.strictEqual(refuseRedisCommand(redis, parseRedisCommand(query).command, true), null, query);
        }
        for (const query of ['SET a 1', 'FLUSHALL', 'EVAL x 0', 'CONFIG GET *', 'SORT l STORE x', 'GETDEL a', '{"command":"flushdb"}']) {
            assert.strictEqual(refuseRedisCommand(redis, parseRedisCommand(query).command, true)?.status, 403, query);
            assert.strictEqual(refuseRedisCommand(redis, parseRedisCommand(query).command, false), null, query);
        }
    });

    test('methods of the client object are not commands', () => {
        for (const command of ['constructor', 'duplicate', 'disconnect', 'sendCommand', 'on', '__proto__', '']) {
            assert.strictEqual(refuseRedisCommand(redis, command.toLowerCase(), false)?.status, 400, command);
        }
        assert.throws(() => parseRedisCommand('{"command":["get"]}'));
    });
});

describe('BigQuery', () => {
    const scope = { projectId: 'plat', datasetId: 'mine', location: 'US' };
    const bigquery = (statistics: object) => {
        const calls: Record<string, unknown>[] = [];
        return { calls, createQueryJob: async (o: object) => { calls.push(o as Record<string, unknown>); return [{ metadata: { statistics } }]; } };
    };
    const check = (statistics: object, sql = 'SELECT 1') => {
        const bq = bigquery(statistics);
        return checkBigQueryQuery(bq as unknown as Parameters<typeof checkBigQueryQuery>[0], sql, scope).then((r) => ({ ...r, calls: bq.calls }));
    };

    test('allows a SELECT on the connector\'s own dataset, after a dry run', async () => {
        const result = await check({ totalBytesProcessed: String(1024 ** 4), query: { statementType: 'SELECT', referencedTables: [{ projectId: 'plat', datasetId: 'mine' }] } });
        assert.strictEqual(result.estimatedCost, 6.25);
        assert.strictEqual(result.calls.length, 1);
        assert.strictEqual(result.calls[0].dryRun, true);
    });

    test('refuses other datasets, projects, routines, scripts and unknown answers', async () => {
        for (const query of [
            { statementType: 'SELECT', referencedTables: [{ projectId: 'plat', datasetId: 'other' }] },
            { statementType: 'SELECT', referencedTables: [{ projectId: 'x', datasetId: 'mine' }] },
            { statementType: 'SELECT', referencedRoutines: [{ projectId: 'plat', datasetId: 'other' }] },
            { statementType: 'SCRIPT' }, { statementType: 'INSERT' }, {}, undefined,
        ]) {
            await assert.rejects(check({ query }), SqlRefusedError, JSON.stringify(query));
        }
    });

    test('refuses sources that BigQuery does not list', () => {
        for (const sql of [
            "SELECT * FROM EXTERNAL_QUERY('c', 'q')", "SELECT * FROM `external_query`('c', 'q')", "SELECT * FROM `\\x45XTERNAL_QUERY`('c','q')",
            'SELECT * FROM INFORMATION_SCHEMA.SCHEMATA', 'SELECT * FROM `region-us`.INFORMATION_SCHEMA.JOBS', 'SELECT * FROM `region-us.INFORMATION_SCHEMA.JOBS`',
            'SELECT * FROM other.INFORMATION_SCHEMA.TABLES', 'SELECT * FROM notmine.INFORMATION_SCHEMA.TABLES', 'SELECT * FROM x.mine.INFORMATION_SCHEMA.TABLES',
            'SELECT * FROM other . /* c */ `INFORMATION_SCHEMA` . TABLES', 'SELECT * FROM other.__TABLES__', "SELECT AI.GENERATE('x')",
        ]) {
            assert.throws(() => assertNoHiddenSources(sql, scope), SqlRefusedError, sql);
        }
        for (const sql of ['SELECT * FROM mine.INFORMATION_SCHEMA.TABLES', 'SELECT * FROM `plat.mine.INFORMATION_SCHEMA.COLUMNS`', "SELECT 'EXTERNAL_QUERY' FROM t", 'SELECT ml.score FROM ml']) {
            assert.doesNotThrow(() => assertNoHiddenSources(sql, scope), sql);
        }
    });
});

describe('access rules', () => {
    const rule = (r: Partial<StorageRbacRule>): StorageRbacRule => ({ id: 'r', type: 'COLUMN_MASK', entity: 'users', roles: ['viewer'], enabled: true, ...r });
    const rules = [rule({ field: 'Email', maskingType: 'FULL' }), rule({ field: 'phone', maskingType: 'HASH' }), rule({ type: 'ROW_FILTER', filterCondition: "org = 'a'" })];

    test('cover results, several result sets, nested fields and samples', () => {
        const row = { org: 'a', EMAIL: 'x@y.z', phone: '555', profile: { email: 'q@r.s', city: 'Pune' } };
        const data = applyAccessRules({ success: true, results: [row, { ...row, org: 'b' }], rowCount: 2, resultSets: [{ results: [row], rowCount: 1 }], samples: [row] }, rules, 'k');
        const [first] = data.results as Record<string, unknown>[];
        assert.strictEqual(data.rowCount, 1);
        assert.strictEqual(first.EMAIL, '********');
        assert.deepStrictEqual(first.profile, { email: '********', city: 'Pune' });
        assert.match(String(first.phone), /^[0-9a-f]{12}\.\.\.$/);
        assert.deepStrictEqual(data.resultSets![0].results, [first]);
        assert.deepStrictEqual(data.samples, []);
    });

    test('hashes are equal for equal values, and depend on the key', () => {
        const hash = (key: string) => (applyAccessRules({ results: [{ phone: '555' }] }, [rules[1]], key).results as { phone: string }[])[0].phone;
        assert.strictEqual(hash('a'), hash('a'));
        assert.notStrictEqual(hash('a'), hash('b'));
    });

    test('apply only to the named roles and only when switched on', () => {
        const storage = (enabled: boolean) => ({ rbacSettings: { enabled, rules, lastUpdated: '' } }) as unknown as StorageConfig;
        assert.strictEqual(rulesForRole(storage(true), 'viewer').length, 3);
        assert.strictEqual(rulesForRole(storage(true), 'admin').length, 0);
        assert.strictEqual(rulesForRole(storage(false), 'viewer').length, 0);
    });

    test('a query counts as written by someone only when it is the same query on the same connector', () => {
        const stored = [
            { query: 'SELECT 1 ', storageId: 's', userId: 'ann', fallbackRole: 'member' },
            { query: 'SELECT 1', storageId: 'other', userId: 'bob', fallbackRole: 'member' },
            { query: 'SELECT 2', storageId: 's', userId: 'cat', fallbackRole: 'viewer' },
        ];
        assert.deepStrictEqual([...authorsOf(stored, 's', 'explain SELECT 1')], [['ann', 'member']]);
        assert.deepStrictEqual([...authorsOf(stored, 's', 'SELECT 1 AS x')], []);
    });
});

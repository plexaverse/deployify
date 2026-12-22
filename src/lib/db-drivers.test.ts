import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
    createMongoClient, createPgClient, createRedisClient, assertDatabaseAddress, openGuardedSocket,
    parseMysqlUri, withoutPgFileOptions,
} from './db-drivers';
import { startFakePostgres } from './testing/fake-postgres';

const require_ = createRequire(createRequire(path.join(process.cwd(), 'package.json')).resolve('pg'));
const { parse } = require_('pg-connection-string') as { parse: (s: string) => Record<string, unknown> };

afterEach(() => {
    delete process.env.DB_ADDRESS_GUARD_MODE;
    delete process.env.IAM_DB_TRUSTED_HOSTS;
});

describe('Postgres connection strings', () => {
    test('options that name a file on this server never reach the driver', () => {
        const base = 'postgresql://u:p%40ss@db.example.test:5432/app';
        for (const extra of [
            '?sslrootcert=/dev/zero',
            '?sslmode=require&sslrootcert=/dev/zero&sslcert=/a&sslkey=/b',
            '?sslroot%63ert=/dev/zero',
            '?sslroot\ncert=/dev/zero',
            '?a=b c&sslroot%63ert=/dev/zero',
            '?application_name=x y&sslrootcert=/dev/zero',
            '?sslrootcert=/ok&sslrootcert=/dev/zero',
        ]) {
            const parsed = parse(withoutPgFileOptions(base + extra));
            assert.ok(!('sslrootcert' in parsed || 'sslcert' in parsed || 'sslkey' in parsed), extra);
            assert.strictEqual(parsed.host, 'db.example.test');
            assert.strictEqual(parsed.password, 'p@ss');
        }
    });

    test('keeps the socket host of generated strings when it has to rewrite them', () => {
        const parsed = parse(withoutPgFileOptions('postgresql://sa@/app?host=/cloudsql/p:r:i&sslcert=/x'));
        assert.strictEqual(parsed.host, '/cloudsql/p:r:i');
        assert.strictEqual(parsed.database, 'app');
        assert.strictEqual(parsed.user, 'sa');
    });

    test('leaves every other string exactly as it was', () => {
        for (const s of ['postgresql://u:p@h/db?sslmode=require', 'postgresql://u:p@/db?host=/cloudsql/a:b:c', 'not a url', '/var/run db']) {
            assert.strictEqual(withoutPgFileOptions(s), s);
        }
    });

    test('a client can be created from a string that names a missing file', async () => {
        const client = await createPgClient('postgresql://u:p@db.example.test/app?sslrootcert=/no/such/file');
        assert.strictEqual(client.host, 'db.example.test');
    });

    test('connects, and survives a server that drops the connection', async () => {
        const server = await startFakePostgres(() => ({ columns: ['n'], rows: [['1']] }));
        const client = await createPgClient(server.url);
        await client.connect();
        assert.deepStrictEqual((await client.query('SELECT 1 AS n')).rows, [{ n: '1' }]);
        server.dropConnections();
        await new Promise((r) => setTimeout(r, 50));
        await assert.rejects(client.query('SELECT 1'));
        await server.close();
    });
});

describe('MySQL connection strings', () => {
    test('cannot switch on several statements or change how the driver connects', () => {
        const options = parseMysqlUri('mysql://u:p%40@h:3307/app?multipleStatements=true&flags=-X&socketPath=/x&debug=true&stream=1&ssl={"rejectUnauthorized":true}&timezone=Z&host=other');
        assert.deepStrictEqual(options, {
            host: 'h', port: 3307, database: 'app', user: 'u', password: 'p@', ssl: { rejectUnauthorized: true }, timezone: 'Z',
        });
        assert.strictEqual(parseMysqlUri('mysql://u:p@h/app').port, 3306);
    });
});

describe('MongoDB connection strings', () => {
    test('refuses to sign in with the identity of this server, or to read its files', async () => {
        for (const query of [
            'authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:gcp,TOKEN_RESOURCE:x',
            'AUTHMECHANISM=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:gcp,TOKEN_RESOURCE:x',
            'tls=true&tlsCAFile=/dev/zero',
            'tls=true&TLSCertificateKeyFile=/dev/zero',
        ]) {
            await assert.rejects(createMongoClient(`mongodb://db.example.test/app?${query}`), /not supported here/, query);
        }
        const client = await createMongoClient('mongodb://u:p@a.example.test,b.example.test/app?tls=true&authSource=admin');
        assert.strictEqual(client.options.hosts.length, 2);
        await client.close();
    });
});

describe('database addresses', () => {
    test('this machine and the metadata service are refused, private ranges only when asked', () => {
        process.env.DB_ADDRESS_GUARD_MODE = 'warn';
        for (const ip of ['127.0.0.1', '169.254.169.254', '0.0.0.0', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fe80::1']) {
            assert.throws(() => assertDatabaseAddress('h', ip), /cannot be reached/, ip);
        }
        for (const ip of ['10.1.2.3', '192.168.1.1', '8.8.8.8', '2001:4860:4860::8888']) assertDatabaseAddress('h', ip);

        process.env.DB_ADDRESS_GUARD_MODE = 'enforce';
        assert.throws(() => assertDatabaseAddress('h', '10.1.2.3'), /cannot be reached/);
        assertDatabaseAddress('h', '8.8.8.8');
        process.env.IAM_DB_TRUSTED_HOSTS = 'db.internal';
        assertDatabaseAddress('db.internal', '10.1.2.3');

        delete process.env.DB_ADDRESS_GUARD_MODE;
        assertDatabaseAddress('h', '127.0.0.1'); // development
    });

    test('the check applies to names, literals, every driver, and before anything is sent', async () => {
        process.env.DB_ADDRESS_GUARD_MODE = 'warn';
        const server = await startFakePostgres();
        for (const host of ['127.0.0.1', 'localhost']) {
            const client = await createPgClient(`postgresql://u:p@${host}:${server.port}/app`);
            await assert.rejects(client.connect(), /cannot be reached/, host);
            await assert.rejects(createRedisClient(`redis://${host}:${server.port}`), /cannot be reached/, host);
            const error = await new Promise<Error>((r) => openGuardedSocket(server.port, host).on('error', r));
            assert.match(error.message, /cannot be reached/);
        }
        await assert.rejects(createMongoClient(`mongodb://127.0.0.1:${server.port}/app`), /cannot be reached/);
        assert.deepStrictEqual(server.statements, []);
        await server.close();
    });
});

test('no other file opens a database connection itself', () => {
    const own: string[] = [];
    const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) && !full.endsWith('lib/db-drivers.ts')) {
                const source = fs.readFileSync(full, 'utf8');
                if (/new (Pg)?Client\(|mysql\.createConnection\(|new MongoClient\(|new Redis\(/.test(source)) own.push(path.relative(process.cwd(), full));
            }
        }
    };
    walk(path.join(process.cwd(), 'src'));
    assert.deepStrictEqual(own, []);
});

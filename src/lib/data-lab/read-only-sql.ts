import type { Client as PgClient, QueryConfig } from 'pg';
import type { Connection } from 'mysql2/promise';
import { MAX_ROWS, STATEMENT_TIMEOUT_MS } from './limits';
import { parseReadOnlySql } from './sql-text';

type Row = Record<string, unknown>;

/**
 * Runs each statement in a transaction the database itself keeps read-only. Statements go one at
 * a time over the extended protocol, where Postgres refuses more than one command per message, so
 * nothing can end the transaction and continue outside it.
 */
export async function runPostgresReadOnly(client: PgClient, query: string, params: unknown[] = []): Promise<Row[][]> {
    const statements = parseReadOnlySql(query, 'postgres');
    const single = (text: string, values: unknown[] = []) =>
        client.query({ text, values, queryMode: 'extended' } as QueryConfig);

    await client.query('BEGIN TRANSACTION READ ONLY');
    try {
        await client.query(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
        const results: Row[][] = [];
        for (const [i, { text, skeleton }] of statements.entries()) {
            if (/^(SELECT|WITH)/i.test(skeleton)) {
                // With a cursor the database sends only the rows that are asked for.
                await single(`DECLARE dfy_c${i} NO SCROLL CURSOR FOR ${text}`, params);
                results.push((await client.query(`FETCH ${MAX_ROWS} FROM dfy_c${i}`)).rows);
                await client.query(`CLOSE dfy_c${i}`);
            } else {
                results.push(((await single(text, params)).rows || []).slice(0, MAX_ROWS));
            }
        }
        return results;
    } finally {
        await client.query('ROLLBACK').catch(() => { });
    }
}

/** The same for MySQL. The connection must have been opened with `multipleStatements` off. */
export async function runMysqlReadOnly(connection: Connection, query: string, params: unknown[] = []): Promise<Row[][]> {
    // Values are filled in first, because `?` placeholders are counted across the whole text.
    const statements = parseReadOnlySql(params.length > 0 ? connection.format(query, params) : query, 'mysql');

    // Not every server knows all of these. The read-only transaction below is the one that must work.
    for (const setting of [
        'TRANSACTION READ ONLY',
        `max_execution_time = ${STATEMENT_TIMEOUT_MS}`,
        `sql_select_limit = ${MAX_ROWS}`,
    ]) {
        await connection.query(`SET SESSION ${setting}`).catch(() => { });
    }
    await connection.query('START TRANSACTION READ ONLY');
    try {
        const results: Row[][] = [];
        for (const { text } of statements) {
            const [rows] = await connection.query(text);
            results.push(Array.isArray(rows) ? (rows as Row[]).slice(0, MAX_ROWS) : []);
        }
        return results;
    } finally {
        await connection.query('ROLLBACK').catch(() => { });
    }
}

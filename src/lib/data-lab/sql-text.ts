/**
 * Reads SQL the way the database will: strings, quoted names, comments and dollar quotes are
 * recognised, so a word inside a string is not mistaken for a command and a command inside a
 * comment trick is not overlooked. This gives early, readable errors. What actually keeps a
 * query read-only is the read-only transaction in read-only-sql.ts.
 */
export type SqlDialect = 'postgres' | 'mysql' | 'bigquery' | 'spanner';

export interface SqlStatement {
    /** The statement exactly as written. This is what is sent. */
    text: string;
    /** The same without comments, and with strings and quoted names emptied. This is what is checked. */
    skeleton: string;
}

export class SqlRefusedError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'SqlRefusedError';
    }
}

const WORD = /[A-Za-z0-9_$\u0080-\uffff]/;
const DOLLAR_TAG = /\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/y;

/** Index just after the closing quote, or the end of the text when it is never closed. */
function endOfQuoted(sql: string, start: number, quote: string, backslashEscapes: boolean): number {
    let i = start;
    while (i < sql.length) {
        if (backslashEscapes && sql[i] === '\\') i += 2;
        else if (sql.startsWith(quote, i)) return i + quote.length;
        else i++;
    }
    return sql.length;
}

function endOfBlockComment(sql: string, start: number, nested: boolean): number {
    let depth = 1;
    let i = start + 2;
    while (i < sql.length && depth > 0) {
        if (sql.startsWith('*/', i)) { depth--; i += 2; }
        else if (nested && sql.startsWith('/*', i)) { depth++; i += 2; }
        else i++;
    }
    return i;
}

export function splitSql(sql: string, dialect: SqlDialect, keepNames = false): SqlStatement[] {
    const statements: SqlStatement[] = [];
    const backslashes = dialect !== 'postgres';
    const hashComments = dialect !== 'postgres';
    let skeleton: string[] = [];
    let start = 0;
    let i = 0;

    const finish = (end: number) => {
        const bare = skeleton.join('').trim();
        if (bare) statements.push({ text: sql.slice(start, end).trim(), skeleton: bare });
        skeleton = [];
        start = end + 1;
    };

    while (i < sql.length) {
        const c = sql[i];

        if (sql.startsWith('--', i) && (dialect !== 'mysql' || i + 2 >= sql.length || /\s/.test(sql[i + 2])) || (hashComments && c === '#')) {
            const newline = sql.indexOf('\n', i);
            i = newline === -1 ? sql.length : newline;
            skeleton.push(' ');
        } else if (sql.startsWith('/*', i)) {
            if (dialect === 'mysql' && /^\/\*M?!/i.test(sql.slice(i, i + 4))) {
                // MySQL runs what is inside these.
                throw new SqlRefusedError('Forbidden: Version comments (/*! ... */) are not allowed in Data Lab');
            }
            i = endOfBlockComment(sql, i, dialect === 'postgres');
            skeleton.push(' ');
        } else if (c === "'" || (c === '"' && dialect !== 'postgres')) {
            const triple = (dialect === 'bigquery' || dialect === 'spanner') && sql.startsWith(c.repeat(3), i);
            const quote = triple ? c.repeat(3) : c;
            const isEscapeString = dialect === 'postgres' && /[eE]/.test(sql[i - 1] || '') && !WORD.test(sql[i - 2] || '');
            i = endOfQuoted(sql, i + quote.length, quote, backslashes || isEscapeString);
            skeleton.push("''");
        } else if ((c === '"' && dialect === 'postgres') || (c === '`' && dialect !== 'postgres')) {
            const end = endOfQuoted(sql, i + 1, c, dialect === 'bigquery' || dialect === 'spanner');
            skeleton.push(keepNames ? sql.slice(i, end) : '""');
            i = end;
        } else if (c === '$' && dialect === 'postgres' && !WORD.test(sql[i - 1] || '')) {
            DOLLAR_TAG.lastIndex = i;
            const tag = DOLLAR_TAG.exec(sql)?.[0];
            if (tag) {
                i = endOfQuoted(sql, i + tag.length, tag, false);
                skeleton.push("''");
            } else {
                skeleton.push(c);
                i++;
            }
        } else if (c === ';') {
            finish(i);
            i++;
        } else {
            skeleton.push(c);
            i++;
        }
    }
    finish(sql.length);
    return statements;
}

const ALLOWED_START = /^(SELECT|SHOW|DESCRIBE|EXPLAIN|DISCOVER_SCHEMA|WITH)/i;

const CHANGES_DATA = new RegExp(`\\b(?:${[
    'INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'CREATE', 'REPLACE', 'TRUNCATE',
    'GRANT', 'REVOKE', 'SET', 'EXECUTE', 'PREPARE', 'CALL', 'MERGE', 'RENAME', 'COMMENT',
    'VACUUM', 'COPY', 'LOAD', 'LOCK', 'UNLOCK',
].join('|')})\\b`, 'i');

/**
 * Things a read-only transaction does not stop. Looked for in the whole text, strings
 * included, so they cannot be hidden by a server that reads quotes in another way.
 */
const ALWAYS_REFUSED: Partial<Record<SqlDialect, RegExp>> = {
    postgres: new RegExp([
        '\\bpg_(?:terminate_backend|cancel_backend|reload_conf|rotate_logfile|switch_wal|promote|create_restore_point)\\b',
        '\\bpg_(?:drop|create_physical|create_logical|copy_physical|copy_logical)_replication_slot\\b',
        '\\bpg_(?:logical_slot_get\\w*|replication_slot_advance|read_file|read_binary_file|ls_dir)\\b',
        '\\blo_(?:import|export|unlink|put|from_bytea|create|creat)\\b',
        '\\bdblink\\w*',
        '\\bU&"', // a quoted name written in escapes
    ].join('|'), 'i'),
    mysql: /\b(?:outfile|dumpfile|load_file)\b/i,
};

/** Splits a query and throws SqlRefusedError unless every statement only reads. */
export function parseReadOnlySql(sql: string, dialect: SqlDialect): SqlStatement[] {
    const refused = ALWAYS_REFUSED[dialect]?.exec(sql);
    if (refused) {
        throw new SqlRefusedError(`Forbidden: "${refused[0]}" is not allowed in Data Lab`);
    }
    const statements = splitSql(sql, dialect);
    for (const { skeleton } of statements) {
        const changesData = CHANGES_DATA.test(skeleton);
        if (changesData && /^(EXPLAIN|WITH)/i.test(skeleton)) {
            throw new SqlRefusedError('Forbidden: This query contains data-modifying statements');
        }
        if (changesData || !ALLOWED_START.test(skeleton)) {
            throw new SqlRefusedError('Forbidden: Only read-only queries are allowed in Data Lab');
        }
    }
    return statements;
}

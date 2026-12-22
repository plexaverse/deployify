import dns from 'node:dns';
import net from 'node:net';
import type { Client as PgClient, ClientConfig } from 'pg';
import type { Connection, ConnectionOptions } from 'mysql2/promise';
import type { MongoClient, MongoClientOptions } from 'mongodb';
import type { Redis, RedisOptions } from 'ioredis';
import { isBlockedIp } from '@/lib/security/ssrf';

/**
 * The only place that opens a connection to a database a tenant described.
 *
 * A connection string is more than an address: drivers also read options from it. Some name
 * files on THIS server (`sslrootcert=/dev/zero` is read synchronously and freezes the whole
 * process), some switch on features the caller turned off, and some send this server's own
 * cloud identity to the database. The string is also handed to the tenant's app, where such
 * an option can be valid, so it is not refused when saved. It is cleaned here, on use.
 */

export class DatabaseAddressError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'DatabaseAddressError';
    }
}

type AddressGuardMode = 'off' | 'warn' | 'enforce';

/**
 * `warn` (default in production): addresses of this machine and the cloud metadata service are
 * refused, other private ranges are allowed and logged, because a managed Redis or a database
 * behind a VPC has one. `enforce` refuses private ranges too, except IAM_DB_TRUSTED_HOSTS.
 * Off outside production, where databases normally run on localhost.
 */
export function getAddressGuardMode(): AddressGuardMode {
    const raw = process.env.DB_ADDRESS_GUARD_MODE;
    if (raw === 'off' || raw === 'warn' || raw === 'enforce') return raw;
    return process.env.NODE_ENV === 'production' ? 'warn' : 'off';
}

function isLocalAddress(ip: string): boolean {
    const v4 = ip.toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
    return /^(0|127)\./.test(v4) || v4.startsWith('169.254.') || v4 === '::' || v4 === '::1' || /^fe[89ab]/.test(v4)
        || /^::ffff:(0|7f[0-9a-f]{2}|a9fe):/.test(v4);
}

export function assertDatabaseAddress(host: string, ip: string): void {
    const mode = getAddressGuardMode();
    if (mode === 'off' || !isBlockedIp(ip)) return;

    const trusted = (process.env.IAM_DB_TRUSTED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase());
    if (trusted.includes(host.toLowerCase()) || trusted.includes(ip)) return;

    if (isLocalAddress(ip) || mode === 'enforce') {
        throw new DatabaseAddressError('This database address cannot be reached from Deployify. Use a public host name.');
    }
    console.warn(`[DbAddress] connecting to a private address: ${host}`);
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** `dns.lookup` that checks the answer, so the address checked is the address connected to. */
export function guardedLookup(hostname: string, options: dns.LookupOptions, callback: LookupCallback): void {
    dns.lookup(hostname, options, (err, address, family) => {
        if (err) return callback(err, address as string, family);
        try {
            const found = Array.isArray(address) ? (address as dns.LookupAddress[]).map((a) => a.address) : [address as string];
            found.forEach((ip) => assertDatabaseAddress(hostname, ip));
        } catch (e) {
            return callback(e as Error, '', 0);
        }
        callback(null, address as string, family);
    });
}

/** Connects a socket by host and port. A refused address arrives as an ordinary 'error' event. */
function connectGuarded(socket: net.Socket, port: number, host: string, onConnect?: () => void): net.Socket {
    if (net.isIP(host)) {
        try {
            assertDatabaseAddress(host, host);
        } catch (e) {
            process.nextTick(() => socket.destroy(e as Error));
            return socket;
        }
    }
    const connect = net.Socket.prototype.connect.bind(socket) as net.Socket['connect'];
    return connect({ port, host, lookup: guardedLookup as unknown as net.LookupFunction }, onConnect);
}

export function openGuardedSocket(port: number, host: string, onConnect?: () => void): net.Socket {
    return connectGuarded(new net.Socket(), port, host, onConnect);
}

// --- Postgres -------------------------------------------------------------------------------

/** pg-connection-string opens these with readFileSync while parsing. */
const PG_FILE_OPTIONS = ['sslcert', 'sslkey', 'sslrootcert'];

/**
 * Removes options that name a file on this server. Follows the parsing steps of
 * pg-connection-string, so there is no spelling it would accept that is missed here.
 */
export function withoutPgFileOptions(connectionString: string): string {
    let input = connectionString;
    if (/ |%[^a-f0-9]|%[a-f0-9][^a-f0-9]/i.test(input)) {
        input = encodeURI(input).replace(/%25(\d\d)/g, '%$1');
    }
    const DUMMY = '@___DUMMY___/';
    let url: URL;
    let dummy = false;
    try {
        url = new URL(input, 'postgres://base');
    } catch {
        try {
            url = new URL(input.replace('@/', DUMMY), 'postgres://base');
            dummy = true;
        } catch {
            return connectionString; // the driver rejects it as well, before reading any option
        }
    }
    const found = PG_FILE_OPTIONS.filter((name) => url.searchParams.has(name));
    if (found.length === 0) return connectionString;
    found.forEach((name) => url.searchParams.delete(name));
    return dummy ? url.toString().replace(DUMMY, '@/') : url.toString();
}

export async function createPgClient(config: string | ClientConfig): Promise<PgClient> {
    const { Client } = await import('pg');
    const { connectionString, ...rest }: ClientConfig = typeof config === 'string' ? { connectionString: config } : config;

    const client = new Client({
        ...rest,
        ...(connectionString ? { connectionString: withoutPgFileOptions(connectionString) } : {}),
        stream: () => {
            const socket = new net.Socket();
            const original = socket.connect.bind(socket) as (...args: unknown[]) => net.Socket;
            // pg calls connect(port, host), or connect(path) for a unix socket.
            socket.connect = ((...args: unknown[]) => typeof args[1] === 'string'
                ? connectGuarded(socket, Number(args[0]), args[1])
                : original(...args)) as net.Socket['connect'];
            return socket;
        },
    } as ClientConfig);

    // Without a listener, a server that drops an idle connection takes this process down.
    client.on('error', (e) => console.warn('[Postgres] connection lost:', e.message));
    return client;
}

// --- MySQL ----------------------------------------------------------------------------------

/** Options that may come from a connection string. Everything else in it is ignored. */
const MYSQL_URI_OPTIONS = new Set([
    'ssl', 'charset', 'timezone', 'connectTimeout', 'compress', 'dateStrings', 'decimalNumbers',
    'supportBigNumbers', 'bigNumberStrings', 'connectAttributes',
]);

/** Same reading of the string as mysql2's own parseUrl, limited to the options above. */
export function parseMysqlUri(uri: string): ConnectionOptions {
    const url = new URL(uri);
    const options: Record<string, unknown> = {
        host: decodeURIComponent(url.hostname),
        port: parseInt(url.port, 10) || 3306,
        database: decodeURIComponent(url.pathname.slice(1)),
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
    };
    for (const [key, value] of url.searchParams) {
        if (!MYSQL_URI_OPTIONS.has(key) || key in options) continue;
        try {
            options[key] = JSON.parse(value);
        } catch {
            options[key] = value;
        }
    }
    return options as ConnectionOptions;
}

export async function createMysqlConnection(config: string | ConnectionOptions): Promise<Connection> {
    const mysql = await import('mysql2/promise');
    const { uri, ...rest }: ConnectionOptions = typeof config === 'string' ? { uri: config } : config;
    const options: ConnectionOptions = { ...(uri ? parseMysqlUri(uri) : {}), ...rest, multipleStatements: false };

    const connection = await mysql.createConnection(options.socketPath ? options : {
        ...options,
        stream: () => openGuardedSocket(Number(options.port) || 3306, options.host || 'localhost'),
    } as ConnectionOptions);
    connection.on('error', (e: Error) => console.warn('[MySQL] connection lost:', e.message));
    return connection;
}

// --- MongoDB --------------------------------------------------------------------------------

/** These sign in with the identity of the machine the driver runs on, which here is ours. */
const MONGO_MACHINE_LOGINS = new Set(['MONGODB-OIDC', 'MONGODB-AWS', 'GSSAPI']);

export async function createMongoClient(uri: string, options: MongoClientOptions = {}): Promise<MongoClient> {
    const { MongoClient } = await import('mongodb');
    const guarded = getAddressGuardMode() !== 'off';
    const client = new MongoClient(uri, {
        ...options,
        ...(guarded ? { lookup: guardedLookup as unknown as MongoClientOptions['lookup'] } : {}),
    });

    // Checked on what the driver understood, not on the text. Files are only read on connect.
    const parsed = client.options;
    if (parsed.credentials && MONGO_MACHINE_LOGINS.has(String(parsed.credentials.mechanism))) {
        throw new Error('This MongoDB sign-in method is not supported here. Use a user name and password.');
    }
    if (parsed.tlsCAFile || parsed.tlsCRLFile || parsed.tlsCertificateKeyFile) {
        throw new Error('MongoDB options that name a certificate file are not supported here.');
    }
    if (guarded) {
        for (const address of parsed.hosts) {
            if (address.socketPath) throw new DatabaseAddressError('A MongoDB socket path cannot be used here.');
            if (address.host && net.isIP(address.host)) assertDatabaseAddress(address.host, address.host);
        }
    }
    return client;
}

// --- Redis ----------------------------------------------------------------------------------

export async function createRedisClient(uri: string, options: RedisOptions = {}): Promise<Redis> {
    const { default: RedisClient } = await import('ioredis');
    let target: RedisOptions = {};

    if (getAddressGuardMode() !== 'off') {
        // ioredis cannot take a lookup function, so the address is resolved here and used as is.
        const probe = new RedisClient(uri, { ...options, lazyConnect: true });
        const { host = 'localhost', path, tls } = probe.options;
        probe.disconnect();
        if (path) throw new DatabaseAddressError('A Redis socket path cannot be used here.');

        const found = net.isIP(host) ? [{ address: host }] : await dns.promises.lookup(host, { all: true });
        found.forEach(({ address }) => assertDatabaseAddress(host, address));
        target = { host: found[0].address };
        if (tls) target.tls = { ...(typeof tls === 'object' ? tls : {}), ...(net.isIP(host) ? {} : { servername: host }) };
    }

    const client = new RedisClient(uri, { ...options, ...target });
    client.on('error', (e) => console.warn('[Redis] connection error:', e.message));
    return client;
}

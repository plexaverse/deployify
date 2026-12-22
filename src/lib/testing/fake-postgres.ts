import net from 'node:net';

/**
 * A small stand-in for a Postgres server, for tests. It speaks just enough of the wire
 * protocol for the `pg` driver, records what the client sent, and answers from `reply`.
 */
export interface FakeStatement {
    /** 'simple' can carry several statements; 'extended' is one statement, enforced by Postgres. */
    protocol: 'simple' | 'extended';
    sql: string;
    values: string[];
}

export type FakeReply = { columns?: string[]; rows?: Iterable<string[]>; error?: string; drop?: boolean };

const join = (parts: Buffer[]) => Buffer.concat(parts as unknown as Uint8Array[]);
const message = (type: string, body: Buffer = Buffer.alloc(0)) => {
    const head = Buffer.alloc(5);
    head.write(type, 0);
    head.writeInt32BE(body.length + 4, 1);
    return join([head, body]);
};
const int16 = (n: number) => { const b = Buffer.alloc(2); b.writeInt16BE(n); return b; };
const int32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b; };
const text = (s: string) => Buffer.from(s + '\0');

const READY = message('Z', Buffer.from('I'));
const describeRow = (columns: string[]) => message('T', join([
    int16(columns.length),
    ...columns.flatMap((c) => [text(c), int32(0), int16(0), int32(25), int16(-1), int32(-1), int16(0)]),
]));
const dataRow = (values: string[]) => message('D', join([
    int16(values.length),
    ...values.flatMap((v) => [int32(Buffer.byteLength(v)), Buffer.from(v)]),
]));
const errorMessage = (m: string) => message('E', join([Buffer.from('S'), text('ERROR'), Buffer.from('M'), text(m), Buffer.from([0])]));

export async function startFakePostgres(reply: (s: FakeStatement) => FakeReply = () => ({})) {
    const statements: FakeStatement[] = [];
    const sockets = new Set<net.Socket>();

    const server = net.createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.on('error', () => { });
        const send = (data: Buffer) => socket.write(data as unknown as Uint8Array);
        let pending: Buffer = Buffer.alloc(0);
        let started = false;
        let current: FakeStatement = { protocol: 'extended', sql: '', values: [] };
        let failed = false;

        const answer = async (statement: FakeStatement) => {
            statements.push(statement);
            const { columns = [], rows = [], error, drop } = reply(statement);
            if (drop) return void socket.destroy();
            if (error) {
                failed = true;
                send(errorMessage(error));
                return;
            }
            if (columns.length > 0) send(describeRow(columns));
            for (const row of rows) {
                if (socket.destroyed) return;
                if (!send(dataRow(row))) await new Promise((r) => { socket.once('drain', r); socket.once('close', r); });
            }
            if (!socket.destroyed) send(message('C', text('SELECT')));
        };

        let queue = Promise.resolve();
        const handle = (type: string, body: Buffer) => {
            if (type === 'Q') {
                queue = queue.then(() => answer({ protocol: 'simple', sql: body.toString('utf8', 0, body.length - 1), values: [] }))
                    .then(() => { failed = false; if (!socket.destroyed) send(READY); });
            } else if (type === 'P') {
                const nameEnd = body.indexOf(0);
                current = { protocol: 'extended', sql: body.toString('utf8', nameEnd + 1, body.indexOf(0, nameEnd + 1)), values: [] };
                send(message('1'));
            } else if (type === 'B') {
                let at = body.indexOf(0, body.indexOf(0) + 1) + 1;
                at += 2 + body.readInt16BE(at) * 2;
                const count = body.readInt16BE(at);
                at += 2;
                for (let i = 0; i < count; i++) {
                    const length = body.readInt32BE(at);
                    current.values.push(body.toString('utf8', at + 4, at + 4 + Math.max(0, length)));
                    at += 4 + Math.max(0, length);
                }
                send(message('2'));
            } else if (type === 'E') {
                const statement = current;
                queue = queue.then(() => answer(statement));
            } else if (type === 'S') {
                queue = queue.then(() => { failed = false; if (!socket.destroyed) send(READY); });
            } else if (type === 'X') {
                socket.end();
            }
            void failed;
        };

        socket.on('data', (chunk: Buffer) => {
            pending = join([pending, chunk]);
            for (;;) {
                if (!started) {
                    if (pending.length < 8 || pending.length < pending.readInt32BE(0)) return;
                    const length = pending.readInt32BE(0);
                    const isSslRequest = pending.readInt32BE(4) === 80877103;
                    pending = pending.subarray(length);
                    if (isSslRequest) {
                        socket.write('N');
                        continue;
                    }
                    started = true;
                    send(join([message('R', int32(0)), READY]));
                    continue;
                }
                if (pending.length < 5 || pending.length < 1 + pending.readInt32BE(1)) return;
                const end = 1 + pending.readInt32BE(1);
                handle(String.fromCharCode(pending[0]), pending.subarray(5, end));
                pending = pending.subarray(end);
            }
        });
    });

    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as net.AddressInfo;
    return {
        statements,
        port,
        url: `postgresql://user:secret@127.0.0.1:${port}/app`,
        dropConnections: () => sockets.forEach((s) => s.destroy()),
        close: async () => {
            sockets.forEach((s) => s.destroy());
            await new Promise((r) => server.close(r));
        },
    };
}

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { Agent } from 'undici';
import { guardedLookup, isBlockedIp, ProxyTargetBlockedError } from './ssrf';
import { BodyTooLargeError, readBody, readUpTo } from './proxy-body';

const bytes = (n: number) => new Uint8Array(n).fill(97);
const streamOf = (...chunks: Uint8Array[]) => new ReadableStream<Uint8Array>({
    start(controller) { chunks.forEach((c) => controller.enqueue(c)); controller.close(); },
});

describe('the address is checked when connecting', () => {
    let server: Server;
    let url = '';
    let hits = 0;
    before(async () => {
        server = createServer((req, res) => {
            hits++;
            res.setHeader('content-encoding', 'gzip');
            res.end(gzipSync('hello'));
        });
        await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
        url = `http://localhost:${(server.address() as AddressInfo).port}/`;
    });
    after(() => { server.closeAllConnections(); server.close(); });

    test('the built-in fetch works with an agent from the package', async () => {
        const agent = new Agent();
        const response = await fetch(url, { dispatcher: agent } as RequestInit);
        assert.strictEqual(await response.text(), 'hello');
        await agent.close();
    });

    test('a name that turns out to be internal is never connected to', async () => {
        const agent = new Agent({ connect: { lookup: guardedLookup as never } });
        const before = hits;
        await assert.rejects(
            fetch(url, { dispatcher: agent } as RequestInit),
            (error: { cause?: unknown }) => error.cause instanceof ProxyTargetBlockedError
        );
        assert.strictEqual(hits, before);
        await agent.close();
    });
});

test('internal IPv4 addresses are recognised inside IPv6 ones', () => {
    for (const ip of ['::ffff:a9fe:a9fe', '::a9fe:a9fe', '64:ff9b::a9fe:a9fe', '2002:a9fe:a9fe::1', '64:ff9b::169.254.169.254']) {
        assert.ok(isBlockedIp(ip), ip);
    }
    for (const ip of ['64:ff9b::808:808', '2002:808:808::1', '2607:f8b0:4005:805::200e']) assert.ok(!isBlockedIp(ip), ip);
});

describe('bodies are not read without a limit', () => {
    test('a request body over the limit is refused, one at the limit is not', async () => {
        assert.strictEqual((await readBody(streamOf(bytes(6), bytes(4)), 10)).byteLength, 10);
        assert.strictEqual((await readBody(null, 10)).byteLength, 0);
        await assert.rejects(readBody(streamOf(bytes(6), bytes(5)), 10), BodyTooLargeError);
    });

    test('an endless body is stopped at the source', async () => {
        let cancelled = false;
        const endless = new ReadableStream<Uint8Array>({
            pull(controller) { controller.enqueue(bytes(1000)); },
            cancel() { cancelled = true; },
        });
        await assert.rejects(readBody(endless, 5000), BodyTooLargeError);
        assert.ok(cancelled);
    });

    test('a page over the limit is passed on complete and in order', async () => {
        const parts = [1, 2, 3, 4, 5].map((n) => new Uint8Array(4).fill(n));
        const { rest } = await readUpTo(streamOf(...parts), 9);
        assert.ok(rest);
        assert.deepStrictEqual([...new Uint8Array(await new Response(rest).arrayBuffer())], parts.flatMap((p) => [...p]));
        assert.strictEqual((await readUpTo(streamOf(bytes(9)), 9)).rest, undefined);
    });
});

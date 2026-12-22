/** Reading request and response bodies of tenant apps without holding all of them in memory. */

export class BodyTooLargeError extends Error {
    constructor(public readonly maxBytes: number) {
        super(`Body is larger than ${maxBytes} bytes`);
        this.name = 'BodyTooLargeError';
    }
}

type Bytes = Uint8Array<ArrayBuffer>;

function join(chunks: Uint8Array[], size: number): Bytes {
    const all = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        all.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return all;
}

/** The whole body, or BodyTooLargeError as soon as it passes the limit. */
export async function readBody(stream: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Bytes> {
    const read = await readUpTo(stream, maxBytes);
    if (read.rest) {
        await read.rest.cancel().catch(() => { });
        throw new BodyTooLargeError(maxBytes);
    }
    return read.bytes;
}

/**
 * Up to `maxBytes` of the body. When there is more, `rest` is the complete body again: what was
 * read already, followed by what is still coming.
 */
export async function readUpTo(
    stream: ReadableStream<Uint8Array> | null,
    maxBytes: number
): Promise<{ bytes: Bytes; rest?: ReadableStream<Uint8Array> }> {
    if (!stream) return { bytes: new Uint8Array(0) };

    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return { bytes: join(chunks, size) };
        chunks.push(value);
        size += value.byteLength;
        if (size > maxBytes) break;
    }

    return {
        bytes: new Uint8Array(0),
        rest: new ReadableStream<Uint8Array>({
            async pull(controller) {
                const buffered = chunks.shift();
                if (buffered) return controller.enqueue(buffered);
                const { done, value } = await reader.read();
                if (done) controller.close();
                else controller.enqueue(value);
            },
            cancel: (reason) => reader.cancel(reason),
        }),
    };
}

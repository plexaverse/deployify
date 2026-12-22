/** What one Data Lab query may bring back, whatever the database is willing to send. */
export const MAX_ROWS = 500;
export const MAX_RESULT_BYTES = 50 * 1024 * 1024;
/** Shorter than the 25s request limit, so the database stops working as well. */
export const STATEMENT_TIMEOUT_MS = 20_000;

/** The row limit a caller asked for, kept between 1 and MAX_ROWS. 0 means "all" to some databases. */
export function clampLimit(requested: unknown, fallback = 10): number {
    const n = Math.floor(Number(requested));
    if (!Number.isFinite(n) || n === 0) return fallback;
    return Math.max(1, Math.min(Math.abs(n), MAX_ROWS));
}

/** Reads rows one at a time and stops at the row or size limit. */
export async function collectRows<T>(source: AsyncIterable<T>, sizeOf: (row: T) => number, maxBytes = MAX_RESULT_BYTES): Promise<T[]> {
    const rows: T[] = [];
    let bytes = 0;
    for await (const row of source) {
        bytes += sizeOf(row);
        if (bytes > maxBytes) throw new Error('The result is too large for Data Lab. Select fewer columns or rows.');
        rows.push(row);
        if (rows.length >= MAX_ROWS) break;
    }
    return rows;
}

/**
 * Calls `onExceeded` once when more than `maxBytes` arrived on a connection. Some drivers hand
 * over rows only after reading all of them, so counting rows is not enough. Returns a stop function.
 */
export function watchTraffic(bytesRead: () => number, onExceeded: () => void, maxBytes = MAX_RESULT_BYTES): () => void {
    const timer = setInterval(() => {
        if (bytesRead() <= maxBytes) return;
        clearInterval(timer);
        onExceeded();
    }, 50);
    timer.unref();
    return () => clearInterval(timer);
}

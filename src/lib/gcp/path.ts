/**
 * Safe building blocks for Google Cloud REST paths.
 *
 * Regions, instance names, database names and project ids reach these paths from project and
 * connector records, and some of those fields are written by tenants. All tenants share one
 * Google Cloud project and every call carries the platform's own token, so a value that can
 * change the SHAPE of the path (`/`, `..`, `\`, `?`, `#`) can point the call at someone
 * else's resource: region `asia-south1/services/other#` turns "delete my service" into
 * "delete theirs", because everything after `#` is never sent.
 *
 * encodeURIComponent is not enough on its own: it leaves `.` and `..` as they are, and the
 * URL parser also treats `%2e%2e` as `..`. So these helpers refuse instead of escaping. No
 * valid Google Cloud name contains any of the refused characters.
 */
export class UnsafeGcpNameError extends Error {
    constructor(value: unknown) {
        super(`Invalid Google Cloud name or region: ${JSON.stringify(String(value).slice(0, 80))}`);
        this.name = 'UnsafeGcpNameError';
    }
}

// Letters, digits and the punctuation real names use: `-` (every location), `example.com`,
// `us-central1`, `my_dataset`. Never / \ ? # % whitespace, quotes or shell characters.
const SEGMENT = /^[A-Za-z0-9_~$.+-]+$/;

export function isSafeGcpSegment(value: unknown): boolean {
    const text = String(value);
    // The one real name with brackets: Firestore's default database.
    if (text === '(default)') return true;
    return SEGMENT.test(text) && text !== '.' && text !== '..';
}

/** Returns the value unchanged when it is one plain path segment, otherwise throws. */
export function gcpSegment(value: unknown): string {
    if (!isSafeGcpSegment(value)) throw new UnsafeGcpNameError(value);
    return String(value);
}

/**
 * Template tag: every interpolated value must be exactly one path segment.
 *
 *     gcpPath`projects/${projectId}/locations/${region}/instances/${name}`
 */
export function gcpPath(parts: TemplateStringsArray, ...values: unknown[]): string {
    return parts.reduce((path, part, i) => path + part + (i < values.length ? gcpSegment(values[i]) : ''), '');
}

/** For a complete resource name read back from a record, e.g. `projects/p/operations/o`. */
export function gcpResourceName(name: string): string {
    for (const segment of String(name).split('/')) gcpSegment(segment);
    return name;
}

/** A Google Cloud project id (not a project number, and never a path). */
export function isGcpProjectId(value: unknown): value is string {
    return typeof value === 'string' && /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value);
}

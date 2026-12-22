/**
 * Whether a database may be dropped when a pull request closes.
 *
 * The name comes from the connector's branching template, which the user can edit. A template
 * without `{identifier}` (`{base}`, `staging`) resolves to a permanent database, and dropping
 * that on PR close destroys real data. So the name must differ from the base database AND
 * carry this PR's own `pr<number>` marker.
 */
export function isEphemeralPrDatabase(
    name: string | null | undefined,
    baseName: string | null | undefined,
    pullRequestNumber: number
): boolean {
    if (!name || name === baseName) return false;
    return new RegExp(`pr${pullRequestNumber}(?![0-9])`, 'i').test(name);
}

/** The database number a Redis address selects. No number means 0. */
export function redisIndex(connectionString: string): number {
    return parseInt(new URL(connectionString).pathname.slice(1), 10) || 0;
}

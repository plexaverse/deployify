import { createHash } from 'node:crypto';

/** The part of the name that says which project a preview database belongs to. */
export function previewOwnerKey(projectId: string): string {
    return createHash('sha256').update(projectId).digest('hex').slice(0, 10);
}

/**
 * Name of a preview Firestore database. All tenants' databases share one Google project, so the
 * name always carries a short hash of the owning project: PR 12 of two projects must not end up
 * in the same database, and closing one must not delete the other's.
 */
export function firestoreBranchName(projectId: string, baseDatabase: string, template: string | undefined, identifier: string): string {
    if (!projectId) throw new Error('A preview Firestore database needs the project it belongs to');
    const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]/g, '-');

    const owner = previewOwnerKey(projectId);
    const pattern = (template || 'db-{identifier}').replace('{base}', baseDatabase === '(default)' ? 'default' : baseDatabase);
    const [before, after] = pattern.includes('{identifier}') ? pattern.split('{identifier}', 2) : [`${pattern}-`, null];

    // Google allows 63 characters. Only the free text around the key is shortened: cutting the
    // pull request number off would stop the clean-up from recognising the database.
    const key = after === null ? owner : `${owner}-${clean(identifier).slice(0, 40)}`;
    const suffix = clean(after || '').slice(0, 10);
    const room = 63 - key.length - suffix.length;
    const prefix = /^[a-z]/.test(clean(before)) ? clean(before) : `db-${clean(before).replace(/^-+/, '')}`;
    return `${prefix.slice(0, room)}${key}${suffix}`.replace(/-+$/, '');
}

import { getDb, Collections } from '@/lib/firebase';
import { getTeamMembership } from '@/lib/db';
import type { Project, StorageConfig } from '@/types';
import { rulesForRole } from './access-rules';

interface StoredQuery {
    query?: string;
    storageId?: string;
    userId?: string;
    /** Assumed when the author has left the team. */
    fallbackRole: string;
}

/** Who wrote exactly this query for this connector: user id to fallback role. */
export function authorsOf(candidates: StoredQuery[], storageId: string, query: string): Map<string, string> {
    const wanted = query.trim().replace(/^EXPLAIN\s+/i, '');
    return new Map(candidates
        .filter((c) => c.storageId === storageId && typeof c.query === 'string' && c.query.trim() === wanted && c.userId)
        .map((c) => [c.userId!, c.fallbackRole]));
}

/**
 * Masking works on column names, so whoever may write free SQL can rename a column and read it
 * anyway. People a rule applies to may therefore run only queries written by someone it does not
 * apply to: a dashboard widget, or a saved query. `EXPLAIN` of such a query is fine as well.
 */
export async function isApprovedQuery(project: Pick<Project, 'id' | 'teamId' | 'userId'>, storage: StorageConfig, query: string): Promise<boolean> {
    const db = getDb();
    const [widgets, saved] = await Promise.all([
        db.collection(Collections.PROJECTS).doc(project.id).collection('storage_dashboards').where('storageId', '==', storage.id).get(),
        db.collection(Collections.SAVED_QUERIES).where('projectId', '==', project.id).get(),
    ]);

    // Viewers cannot create widgets, so the author of one was at least a member at the time.
    const candidates = [
        ...widgets.docs.map((d) => ({ ...d.data(), fallbackRole: 'member' })),
        ...saved.docs.map((d) => ({ ...d.data(), fallbackRole: 'viewer' })),
    ] as StoredQuery[];

    for (const [userId, fallbackRole] of authorsOf(candidates, storage.id, query)) {
        const role = project.teamId
            ? (await getTeamMembership(project.teamId, userId))?.role ?? fallbackRole
            : project.userId === userId ? 'owner' : fallbackRole;
        if (rulesForRole(storage, role).length === 0) return true;
    }
    return false;
}

import { getDb } from '@/lib/firebase';
import type { StorageConfig } from '@/types';
import { resourceFamily } from './resource-ownership';

/**
 * Who a cloud resource name belongs to.
 *
 * Connectors act on a resource through the name recorded on them, and Google lets a name be
 * used again once its resource is gone. So a name must stop counting for its old connectors
 * when the resource is deleted, or when somebody else successfully creates it.
 */
const RESOURCE_CLAIMS = 'resource_claims';

/** Names are unique per kind of resource, and for some kinds only within a region. */
export function claimKey(type: string, name: string, region?: string | null): string | null {
    const family = resourceFamily(type);
    if (!family || !name) return null;
    const regional = family === 'memorystore-redis' || family === 'alloydb';
    return [family, regional ? region || 'unknown' : 'global', name].join('__');
}

function keyOf(storage: StorageConfig, projectRegion?: string | null): string | null {
    return claimKey(storage.type, String(storage.metadata?.resourceName || '').trim(), (storage.metadata?.region as string) || projectRegion);
}

/** The same connectors, where those that pointed at `key` no longer control anything. */
export function withoutClaim(configs: StorageConfig[], key: string, projectRegion?: string | null): StorageConfig[] {
    return configs.map((storage) => {
        if (keyOf(storage, projectRegion) !== key) return storage;
        const { resourceName, ...metadata } = storage.metadata || {};
        return {
            ...storage,
            status: 'error' as const,
            lastError: 'The cloud resource behind this connector was deleted.',
            updatedAt: new Date(),
            metadata: { ...metadata, provisioned: false, releasedResourceName: resourceName },
        };
    });
}

/**
 * Records that `projectId` just created this resource. Creating it proves the name was free, so
 * a connector of another project that still carries the name is out of date and loses it.
 */
export async function recordClaim(projectId: string, storage: StorageConfig, projectRegion?: string | null): Promise<void> {
    const key = keyOf(storage, projectRegion);
    if (!key || process.env.MOCK_DB === 'true') return;
    try {
        const db = getDb();
        const ref = db.collection(RESOURCE_CLAIMS).doc(key);
        const previous = await db.runTransaction(async (tx) => {
            const doc = await tx.get(ref);
            tx.set(ref, { projectId, storageId: storage.id, createdAt: new Date() });
            return doc.exists ? (doc.data() as { projectId?: string }).projectId : undefined;
        });
        if (previous && previous !== projectId) {
            const { getProjectById, updateProject } = await import('@/lib/db');
            const old = await getProjectById(previous);
            if (old) {
                await updateProject(previous, { storageConfigs: withoutClaim(old.storageConfigs || [], key, old.region) });
                console.warn(`[Claims] ${key} moved to a new project; the previous connector was released.`);
            }
        }
    } catch (e) {
        // The resource exists by now, so the connector has to be saved either way.
        console.error(`[Claims] Could not record ${key}:`, e);
    }
}

/** Forgets the name after its resource was deleted. */
export async function dropClaim(projectId: string, key: string): Promise<void> {
    if (process.env.MOCK_DB === 'true') return;
    try {
        const ref = getDb().collection(RESOURCE_CLAIMS).doc(key);
        const doc = await ref.get();
        if (doc.exists && (doc.data() as { projectId?: string }).projectId === projectId) await ref.delete();
    } catch (e) {
        console.error(`[Claims] Could not drop ${key}:`, e);
    }
}

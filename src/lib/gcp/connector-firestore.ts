import type { Firestore } from 'firebase-admin/firestore';
import { getNamedDb } from '@/lib/firebase';
import type { StorageConfig } from '@/types';

/**
 * The tenant's own Firestore database, or null when the connector has none.
 *
 * `getDb()` is Deployify's control plane and must never be used for a connector. The name comes
 * only from metadata the server wrote while provisioning: the connection string is tenant input.
 */
export function getConnectorFirestore(storage: Pick<StorageConfig, 'metadata'>): Firestore | null {
    if (storage.metadata?.provisioned !== true) return null;
    try {
        return getNamedDb((storage.metadata.resourceName as string | undefined) || '');
    } catch {
        return null;
    }
}

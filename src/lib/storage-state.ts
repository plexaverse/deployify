import type { Tone } from '@/components/kit';
import type { StorageConfig } from '@/types';

export type StorageState = 'healthy' | 'degraded' | 'unhealthy' | 'provisioning' | 'unknown';

/** How a database is doing, in the words every screen uses. `order` puts the worst first. */
export const STORAGE_STATES: Record<StorageState, { text: string; tone: Tone; order: number }> = {
    unhealthy: { text: 'Not answering', tone: 'error', order: 0 },
    degraded: { text: 'Slow', tone: 'warn', order: 1 },
    provisioning: { text: 'Being set up', tone: 'info', order: 2 },
    unknown: { text: 'Not checked yet', tone: 'idle', order: 3 },
    healthy: { text: 'Healthy', tone: 'live', order: 4 },
};

export interface StorageHealth {
    status?: string;
    latency?: number;
    baselineLatency?: number;
    jitterScore?: number;
    isPredictiveDegraded?: boolean;
}

export const storageHealthOf = (db: StorageConfig) => db.metadata?.health as StorageHealth | undefined;

export function storageStateOf(db: StorageConfig): StorageState {
    if (db.status === 'error') return 'unhealthy';
    if (db.status === 'provisioning') return 'provisioning';
    const status = storageHealthOf(db)?.status;
    return status && status in STORAGE_STATES ? (status as StorageState) : 'unknown';
}

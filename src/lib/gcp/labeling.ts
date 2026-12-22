import { getGcpAccessToken } from './auth';
import { fetchDeployifyProjectLabel, resolveManagedResourceName, resourceFamily, sanitizeLabel } from '@/lib/gcp/resource-ownership';
import { config } from '@/lib/config';
import type { StorageConfig, Project } from '@/types';
import { gcpPath } from '@/lib/gcp/path';

/** Labels every resource gets when it is created, so its owner is known from the first moment. */
export function deployifyLabels(project: Pick<Project, 'id' | 'teamId'>, environment?: string): Record<string, string> {
    return {
        'deployify-team-id': sanitizeLabel(project.teamId || 'personal'),
        'deployify-project-id': sanitizeLabel(project.id),
        'deployify-environment': sanitizeLabel(environment || 'production'),
        'managed-by': 'deployify'
    };
}

/**
 * Synchronize Deployify project metadata to GCP resource labels for cost attribution
 */
export async function syncResourceLabels(
    project: Project,
    storage: StorageConfig
): Promise<{ success: boolean; error?: string }> {
    if (process.env.MOCK_DB === 'true') {
        return { success: true };
    }

    const gcpProjectId = storage.providerProjectId || config.gcp.projectId || process.env.GCP_PROJECT_ID;

    // SECURITY: this WRITES `deployify-project-id`, which every ownership check now treats as
    // proof. Deriving the target from the free-text display name would let a tenant stamp
    // their own label onto another tenant's instance and thereby grant themselves ownership
    // of it. Only a server-written resourceName may be labelled.
    const resourceName = resolveManagedResourceName(storage);
    if (!resourceName) {
        console.warn(`[Labeling] Connector ${storage.id} has no server-written resourceName; skipping label sync.`);
        return { success: true };
    }

    const region = (storage.metadata?.region as string) || project.region || 'us-central1';

    const labels = deployifyLabels(project, storage.environment);

    try {
        // The label is proof of ownership, so one that names another project stays as it is.
        const family = resourceFamily(storage.type);
        const current = family ? await fetchDeployifyProjectLabel(family, resourceName, region, gcpProjectId!) : null;
        if (current && current !== labels['deployify-project-id']) {
            console.error(`[Labeling] ${resourceName} is labelled for another project; not relabelling it for ${project.id}.`);
            return { success: false, error: 'This resource belongs to another project' };
        }

        if (storage.type.includes('cloud-sql')) {
            return await syncCloudSqlLabels(gcpProjectId!, resourceName, labels);
        } else if (storage.type === 'memorystore-redis') {
            return await syncMemorystoreLabels(gcpProjectId!, region, resourceName, labels);
        }

        return { success: true }; // Skip for types without direct labeling support here
    } catch (error) {
        console.error(`[Labeling] Failed for ${storage.id}:`, error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Unknown labeling error'
        };
    }
}

/**
 * Update labels for a Cloud SQL instance
 */
async function syncCloudSqlLabels(
    projectId: string,
    instanceId: string,
    labels: Record<string, string>
): Promise<{ success: boolean; error?: string }> {
    const accessToken = await getGcpAccessToken();
    const url = `https://sqladmin.googleapis.com/v1/${gcpPath`projects/${projectId}/instances/${instanceId}`}`;

    const response = await fetch(url, {
        method: 'PATCH',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            settings: {
                userLabels: labels
            }
        }),
    });

    if (!response.ok) {
        throw new Error(`Cloud SQL labeling failed: ${await response.text()}`);
    }

    return { success: true };
}

/**
 * Update labels for a Memorystore (Redis) instance
 */
async function syncMemorystoreLabels(
    projectId: string,
    region: string,
    instanceId: string,
    labels: Record<string, string>
): Promise<{ success: boolean; error?: string }> {
    const accessToken = await getGcpAccessToken();
    const name = gcpPath`projects/${projectId}/locations/${region}/instances/${instanceId}`;
    const url = `https://redis.googleapis.com/v1/${name}?updateMask=labels`;

    const response = await fetch(url, {
        method: 'PATCH',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ labels }),
    });

    if (!response.ok) {
        throw new Error(`Memorystore labeling failed: ${await response.text()}`);
    }

    return { success: true };
}

import { config } from '@/lib/config';
import { getGcpAccessToken, getGcpProjectNumber } from './auth';

const GCS_API = 'https://storage.googleapis.com/storage/v1';

/** The message is meant for the user. */
export class BucketNotAllowedError extends Error { }

/**
 * Call before Google is asked to read or write an address a user typed in.
 *
 * Imports and exports run with the platform's rights, which cover every bucket of the shared
 * project: exports of other tenants, build caches, uploaded sources. Of those a project may
 * only use its own export bucket. Buckets of other Google projects are open to whoever gave
 * the platform access to them.
 */
export async function assertBucketAllowed(gcsUri: unknown, projectId: string): Promise<void> {
    const match = typeof gcsUri === 'string' ? /^gs:\/\/([a-z0-9][a-z0-9._-]{1,220}[a-z0-9])\/(.+)$/.exec(gcsUri) : null;
    if (!match || /[\u0000-\u001f*?#[\]]/.test(match[2]) || match[2].split('/').includes('..')) {
        throw new BucketNotAllowedError('A storage address looks like gs://bucket/path');
    }
    const bucket = match[1];
    if (process.env.MOCK_DB === 'true' || bucket === `deployify-portability-${projectId}`) return;

    const refused = new BucketNotAllowedError('This bucket cannot be used here. Use one in your own Google Cloud project.');
    const platform = config.gcp.projectId || process.env.GCP_PROJECT_ID || '';
    if (!platform || bucket.includes(platform) || bucket.startsWith('deployify-portability-')) throw refused;

    const unknown = new BucketNotAllowedError('This bucket could not be checked. Please try again.');
    const headers = { Authorization: `Bearer ${await getGcpAccessToken()}` };
    const response = await fetch(`${GCS_API}/b/${encodeURIComponent(bucket)}?fields=projectNumber`, { headers });
    if (response.status === 404) return; // Google will say so itself

    if (response.status === 403) {
        // We may not see its details, which is normal for a bucket of somebody else. It is ours
        // only when it is on the list of our own project.
        const list = await fetch(
            `${GCS_API}/b?project=${encodeURIComponent(platform)}&prefix=${encodeURIComponent(bucket)}&fields=items(name)`,
            { headers }
        );
        if (!list.ok) throw unknown;
        const { items = [] } = await list.json() as { items?: { name: string }[] };
        if (items.some((item) => item.name === bucket)) throw refused;
        return;
    }

    const owner = response.ok ? (await response.json()).projectNumber : null;
    const own = config.gcp.projectNumber || await getGcpProjectNumber(platform);
    if (!owner || !own) throw unknown;
    if (String(owner) === String(own)) throw refused;
}

/**
 * Delete a file from Google Cloud Storage
 */
export async function deleteFile(gcsUri: string): Promise<void> {
    if (process.env.MOCK_DB === 'true') {
        console.log(`[GCS] MOCK: Deleting file ${gcsUri}`);
        return;
    }

    if (!gcsUri.startsWith('gs://')) {
        throw new Error('Invalid GCS URI');
    }

    const accessToken = await getGcpAccessToken();
    const [bucket, ...pathParts] = gcsUri.replace('gs://', '').split('/');
    const objectPath = encodeURIComponent(pathParts.join('/'));

    const response = await fetch(`${GCS_API}/b/${bucket}/o/${objectPath}`, {
        method: 'DELETE',
        headers: {
            Authorization: `Bearer ${accessToken}`,
        },
    });

    if (!response.ok && response.status !== 404) {
        throw new Error(`Failed to delete GCS object: ${await response.text()}`);
    }
}

/**
 * Delete a folder (all objects with a prefix) from Google Cloud Storage
 */
export async function deleteFolder(gcsUri: string): Promise<void> {
    if (process.env.MOCK_DB === 'true') {
        console.log(`[GCS] MOCK: Deleting folder ${gcsUri}`);
        return;
    }

    if (!gcsUri.startsWith('gs://')) {
        throw new Error('Invalid GCS URI');
    }

    const accessToken = await getGcpAccessToken();
    const [bucket, ...pathParts] = gcsUri.replace('gs://', '').split('/');
    const prefix = pathParts.join('/');

    let nextPageToken: string | undefined;

    do {
        // 1. List objects with prefix (handling pagination)
        const url = `${GCS_API}/b/${bucket}/o?prefix=${encodeURIComponent(prefix)}${nextPageToken ? `&pageToken=${nextPageToken}` : ''}`;
        const listResponse = await fetch(url, {
            headers: {
                Authorization: `Bearer ${accessToken}`,
            },
        });

        if (!listResponse.ok) {
            if (listResponse.status === 404) return;
            throw new Error(`Failed to list GCS objects: ${await listResponse.text()}`);
        }

        const data = await listResponse.json();
        const items = data.items || [];
        nextPageToken = data.nextPageToken;

        // 2. Delete each object in the current page
        await Promise.all(items.map(async (item: { name: string }) => {
            const delResponse = await fetch(`${GCS_API}/b/${bucket}/o/${encodeURIComponent(item.name)}`, {
                method: 'DELETE',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                },
            });
            if (!delResponse.ok && delResponse.status !== 404) {
                console.warn(`[GCS] Failed to delete object ${item.name}: ${await delResponse.text()}`);
            }
        }));
    } while (nextPageToken);
}

import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert';
import type { Project, StorageConfig } from '@/types';
import { claimKey, withoutClaim } from './resource-claims';
import { resolveManagedResourceName, resolveOwnedResourceNames } from './resource-ownership';
import { assertTrustedIamTarget } from './iam-connection';
import { getConnectionString } from './memorystore';

const storage = (over: Partial<StorageConfig>): StorageConfig => ({
    id: 's1', type: 'memorystore-redis', name: 'cache', status: 'active', environment: 'both',
    metadata: { provisioned: true, resourceName: 'cache', region: 'us-central1' }, createdAt: new Date(), updatedAt: new Date(), ...over,
} as StorageConfig);

describe('who a resource name belongs to', () => {
    test('names are separate per kind, and per region where Google allows that', () => {
        assert.notStrictEqual(claimKey('memorystore-redis', 'a', 'us-central1'), claimKey('memorystore-redis', 'a', 'asia-south1'));
        assert.notStrictEqual(claimKey('bigquery', 'a'), claimKey('firestore', 'a'));
        assert.strictEqual(claimKey('cloud-sql-postgres', 'a', 'x-y1'), claimKey('cloud-sql-mysql', 'a', 'z-w2'));
        assert.strictEqual(claimKey('neon', 'a'), null);
        assert.strictEqual(claimKey('bigquery', ''), null);
    });

    test('after the resource is gone its other connectors control nothing', () => {
        const other = storage({ id: 's3', metadata: { provisioned: true, resourceName: 'cache', region: 'asia-south1' } });
        const [clone, elsewhere] = withoutClaim([storage({ id: 's2' }), other], claimKey('memorystore-redis', 'cache', 'us-central1')!);
        assert.strictEqual(resolveManagedResourceName(clone), null);
        assert.strictEqual(clone.metadata?.provisioned, false);
        assert.strictEqual(clone.status, 'error');
        assert.strictEqual(elsewhere, other);
        assert.strictEqual(resolveOwnedResourceNames({ id: 'p', storageConfigs: [clone] } as unknown as Project).size, 0);
    });
});

test('a clone in another project may connect to the instance but does not own it', () => {
    process.env.GCP_PROJECT_ID ||= 'plat';
    const project = process.env.GCP_PROJECT_ID;
    const clone = storage({ type: 'cloud-sql-postgres', metadata: { provisioned: false, connectsToResourceName: 'team-db' } });
    const address = (instance: string) => `postgresql://sa@/app?host=/cloudsql/${project}:us-central1:${instance}&enable_iam_auth=true`;
    assert.doesNotThrow(() => assertTrustedIamTarget(address('team-db'), clone));
    assert.throws(() => assertTrustedIamTarget(address('other-db'), clone));
    assert.strictEqual(resolveManagedResourceName(clone), null);
});

describe('the saved address of a Redis instance', () => {
    const realFetch = globalThis.fetch;
    const answers = (authString: unknown, ok = true) => {
        globalThis.fetch = (async (url: string | URL) => String(url).includes('/authString')
            ? { ok, json: async () => ({ authString }), text: async () => '' }
            : { ok: true, json: async () => ({ access_token: 't', expires_in: 3600 }), text: async () => '' }) as unknown as typeof fetch;
    };
    afterEach(() => { globalThis.fetch = realFetch; });

    test('has no password when the instance asks for none', async () => {
        assert.strictEqual(await getConnectionString('a', 'us-central1', { host: '10.0.0.3', port: 6379 }), 'redis://10.0.0.3:6379');
    });

    test('is never saved without the password the instance asks for', async () => {
        answers('p/w');
        assert.strictEqual(await getConnectionString('a', 'us-central1', { host: '10.0.0.3', authEnabled: true }), 'redis://:p%2Fw@10.0.0.3:6379');
        answers(undefined);
        await assert.rejects(getConnectionString('a', 'us-central1', { host: '10.0.0.3', authEnabled: true }), /password/);
        answers('x', false);
        await assert.rejects(getConnectionString('a', 'us-central1', { host: '10.0.0.3', authEnabled: true }), /password/);
    });
});

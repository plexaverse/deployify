import { test, mock } from 'node:test';
import assert from 'node:assert';
import { NextRequest } from 'next/server';

/**
 * Drives the real route handlers with only the network edges replaced, so these cover the
 * wiring (role, ownership, type) and not just the helpers underneath.
 */
type Config = Record<string, unknown> & { metadata?: Record<string, unknown> };
let role = 'member';
let configs: Config[] = [];
let saved: Config[] | null = null;
const gcpCalls: string[] = [];

test('storage routes', async (t) => {
    const realDb = await import('@/lib/db');
    const realCloudSql = await import('@/lib/gcp/cloudsql');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mockModule = (name: string, namedExports: Record<string, unknown>) => (mock as any).module(name, { namedExports });

    mockModule('@/lib/auth', { getSession: async () => ({ user: { id: 'u1' }, accessToken: 't' }) });
    mockModule('@/middleware/rbac', {
        checkProjectAccess: async () => ({
            allowed: true, role,
            project: { id: 'p1', userId: 'u1', teamId: 't1', slug: 'app', region: 'us-central1', storageConfigs: configs },
        }),
    });
    mockModule('@/lib/db', {
        ...realDb,
        updateProject: async (_id: string, update: { storageConfigs?: Config[] }) => { saved = update.storageConfigs ?? null; },
    });
    mockModule('@/lib/audit', { logAuditEvent: async () => {} });
    mockModule('@/lib/gcp/secrets', { upsertSecret: async (id: string) => id, deleteSecret: async () => {}, getSecretValue: async () => '' });
    mockModule('@/lib/gcp/cloudsql', {
        ...realCloudSql,
        deleteInstance: async (name: string) => { gcpCalls.push(`delete ${name}`); return 'op'; },
        promoteReplica: async (name: string) => { gcpCalls.push(`promote ${name}`); return 'op'; },
        updateInstanceSettings: async (name: string) => { gcpCalls.push(`update ${name}`); return 'op'; },
    });

    const storageRoute = await import('./[id]/storage/route');
    const replicaRoute = await import('./[id]/storage/[storageId]/replica/route');
    const promoteRoute = await import('./[id]/storage/[storageId]/replica/promote/route');

    const connector = (over: Config): Config => ({ id: 's1', name: 'DB', status: 'active', environment: 'both', ...over });
    const json = (method: string, body: unknown, query = '') =>
        new NextRequest(`http://localhost/api/x${query}`, { method, body: body ? JSON.stringify(body) : undefined });
    const patch = (body: Record<string, unknown>) =>
        storageRoute.PATCH(json('PATCH', { storageId: 's1', ...body }), { params: Promise.resolve({ id: 'p1' }) });
    const params = { params: Promise.resolve({ id: 'p1', storageId: 's1' }) };

    const reset = () => { role = 'member'; saved = null; gcpCalls.length = 0; delete process.env.MOCK_DB; };

    await t.test('a provisioned connector cannot be re-typed into another GCP service', async () => {
        reset();
        configs = [connector({ type: 'bigquery', metadata: { provisioned: true, resourceName: 'victim-prod-db' } })];
        const res = await patch({ type: 'cloud-sql-postgres' });
        assert.strictEqual(res.status, 400);
        assert.strictEqual(saved, null);
    });

    await t.test('an external connector with replicas cannot be re-typed into Cloud SQL', async () => {
        reset();
        configs = [connector({ type: 'neon', metadata: { replicas: [{ id: 'r1', name: 'victim-db', connectionString: 'x' }] } })];
        assert.strictEqual((await patch({ type: 'cloud-sql-postgres' })).status, 400);
    });

    await t.test('ordinary edits still work, including re-typing an unprovisioned connector', async () => {
        reset();
        configs = [connector({ type: 'generic', metadata: {} })];
        assert.strictEqual((await patch({ type: 'cloud-sql-postgres', name: 'New' })).status, 200);
        assert.strictEqual(saved?.[0].type, 'cloud-sql-postgres');

        // The edit form always sends the current type back.
        configs = [connector({ type: 'cloud-sql-postgres', metadata: { provisioned: true, resourceName: 'db', tier: 'db-f1-micro' } })];
        assert.strictEqual((await patch({ type: 'cloud-sql-postgres', name: 'Renamed', metadata: { tier: 'db-g1-small' } })).status, 200);
        assert.strictEqual(saved?.[0].name, 'Renamed');
        assert.deepStrictEqual(gcpCalls, ['update db']);
    });

    await t.test('a provisioned connector without a GCP resource can be edited', async () => {
        reset();
        configs = [connector({ type: 'mongodb-atlas', metadata: { provisioned: true } })];
        const res = await patch({ name: 'Renamed', metadata: { secretOnly: true } });
        assert.strictEqual(res.status, 200);
        assert.strictEqual(saved?.[0].name, 'Renamed');
    });

    await t.test('a client cannot plant resource names through metadata', async () => {
        reset();
        configs = [connector({ type: 'cloud-sql-postgres', metadata: { provisioned: true, resourceName: 'mine' } })];
        const planted = { supersededResourceName: 'v', targetInstanceName: 'v', promotedReplicaName: 'v', lastOperation: 'migrate_region', baseIngestionUri: 'gs://v' };
        assert.strictEqual((await patch({ metadata: { ...planted, secretOnly: true } })).status, 200);
        const metadata = saved?.[0].metadata ?? {};
        for (const key of Object.keys(planted)) assert.strictEqual(metadata[key], undefined, key);
        assert.strictEqual(metadata.resourceName, 'mine');
        assert.strictEqual(metadata.secretOnly, true);
    });

    await t.test('deleting an external replica removes the record and never calls GCP', async () => {
        reset();
        role = 'owner';
        configs = [connector({ type: 'neon', metadata: { replicas: [{ id: 'r1', name: 'victim-prod-db', connectionString: 'x' }] } })];
        const res = await replicaRoute.DELETE(json('DELETE', null, '?replicaId=r1'), params);
        assert.strictEqual(res.status, 200);
        assert.deepStrictEqual(gcpCalls, []);
        assert.deepStrictEqual(saved?.[0].metadata?.replicas, []);

        const promote = await promoteRoute.POST(json('POST', { replicaId: 'r1' }), params);
        assert.notStrictEqual(promote.status, 200);
        assert.deepStrictEqual(gcpCalls, []);
    });

    await t.test('Cloud SQL replicas are still deleted and promoted in GCP', async () => {
        reset();
        role = 'owner';
        const make = () => [connector({ type: 'cloud-sql-postgres', metadata: { resourceName: 'db', replicas: [{ id: 'r1', name: 'db-replica-ab12', status: 'active' }] } })];
        configs = make();
        assert.strictEqual((await promoteRoute.POST(json('POST', { replicaId: 'r1' }), params)).status, 200);
        configs = make();
        assert.strictEqual((await replicaRoute.DELETE(json('DELETE', null, '?replicaId=r1'), params)).status, 200);
        assert.deepStrictEqual(gcpCalls, ['promote db-replica-ab12', 'delete db-replica-ab12']);
    });
});

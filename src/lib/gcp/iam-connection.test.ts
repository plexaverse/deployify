import { test, describe, mock } from 'node:test';
import assert from 'node:assert';
import net from 'node:net';
import type { StorageConfig } from '@/types';
import { assertTrustedIamTarget, isTrustedIamTarget, parseIamConnectionString, UntrustedIamTargetError } from './iam-connection';

process.env.GCP_PROJECT_ID = 'plat-1';
const SOCKET = '/cloudsql/plat-1:us-central1:my-db';
const connector = (type: string, metadata: Record<string, unknown> = {}) => ({ id: 's', type, metadata }) as unknown as StorageConfig;
const storage = connector('cloud-sql-postgres', { resourceName: 'my-db' });

describe('isTrustedIamTarget', () => {
    test('accepts every shape Deployify generates', () => {
        assert.ok(isTrustedIamTarget(`postgresql://deployify-sa@/app?host=${SOCKET}&enable_iam_auth=true`));
        assert.ok(isTrustedIamTarget(`mysql://deployify-sa@/app?host=${SOCKET}&enable_iam_auth=true`));
        assert.ok(isTrustedIamTarget('postgresql://sa@/app?host=/cloudsql/example.com:plat:us-central1:db-primary&enable_iam_auth=true'));
    });

    test('generated strings parse into the parts the drivers need', () => {
        const url = parseIamConnectionString(`postgresql://deployify-sa@/app?host=${SOCKET}&enable_iam_auth=true`);
        assert.strictEqual(url.username, 'deployify-sa');
        assert.strictEqual(url.pathname, '/app');
        assert.strictEqual(url.searchParams.get('host'), SOCKET);
        // A string that already names a host is left alone.
        assert.strictEqual(parseIamConnectionString('postgresql://u:p@db.example:6000/app').host, 'db.example:6000');
    });

    test('rejects any host the tenant could be running', () => {
        for (const target of [
            'postgresql://x@evil.example/db?enable_iam_auth=true',
            'postgresql://x@203.0.113.9:6000/db?enable_iam_auth=true',
            'postgresql://x@localhost/db?enable_iam_auth=true&host=evil.example',
            // The socket path must be what the driver uses, not just appear in the string.
            `postgresql://x@evil.example/db?enable_iam_auth=true&note=${SOCKET}`,
            `postgresql://x@localhost/db?enable_iam_auth=true&host=evil.example&host=${SOCKET}`,
            'postgresql://x@/db?enable_iam_auth=true&host=/cloudsql/../tmp/evil:a:b',
            'not a url',
        ]) {
            assert.strictEqual(isTrustedIamTarget(target), false, target);
            assert.throws(() => assertTrustedIamTarget(target, storage), UntrustedIamTargetError);
        }
    });

    test('the instance must be the one the connector was provisioned with', () => {
        const at = (instance: string, project = 'plat-1') =>
            `postgresql://deployify-sa@/app?host=/cloudsql/${project}:us-central1:${instance}&enable_iam_auth=true`;
        assert.doesNotThrow(() => assertTrustedIamTarget(at('my-db'), storage));
        assert.throws(() => assertTrustedIamTarget(at('victim-db'), storage), UntrustedIamTargetError);
        assert.throws(() => assertTrustedIamTarget(at('my-db'), connector('cloud-sql-postgres')), UntrustedIamTargetError);
        assert.throws(() => assertTrustedIamTarget(at('my-db'), connector('bigquery', { resourceName: 'my-db' })), UntrustedIamTargetError);

        const withReplica = connector('cloud-sql-postgres', { resourceName: 'my-db', replicas: [{ name: 'my-db-replica-x1' }] });
        assert.doesNotThrow(() => assertTrustedIamTarget(at('my-db-replica-x1'), withReplica));
        assert.doesNotThrow(() => assertTrustedIamTarget(at('c1-primary'), connector('alloydb', { resourceName: 'c1' })));
        // A tenant's own GCP project is not ours to police.
        assert.doesNotThrow(() => assertTrustedIamTarget(at('anything', 'their-project'), storage));
    });

    test('an operator can vouch for a specific host', () => {
        process.env.IAM_DB_TRUSTED_HOSTS = '10.1.2.3, db.internal';
        assert.ok(isTrustedIamTarget('postgresql://sa@10.1.2.3/db?enable_iam_auth=true'));
        assert.ok(!isTrustedIamTarget('postgresql://sa@10.1.2.4/db?enable_iam_auth=true'));
        delete process.env.IAM_DB_TRUSTED_HOSTS;
    });
});

test('the platform access token never reaches a server the tenant controls', async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (mock as any).module('./auth', {
        namedExports: { getGcpAccessToken: async () => 'PLATFORM-TOKEN', getGcpProjectNumber: async () => '1' },
    });
    delete process.env.MOCK_DB;

    // Speaks just enough Postgres to ask for a cleartext password.
    let connections = 0;
    let received = '';
    const server = net.createServer((socket) => {
        connections++;
        let asked = false;
        socket.on('error', () => {});
        socket.on('data', (data) => {
            if (!asked && data.length === 8) return void socket.write('N');
            if (!asked) { asked = true; return void socket.write(new Uint8Array([0x52, 0, 0, 0, 8, 0, 0, 0, 3])); }
            received += data.toString('utf8');
            socket.destroy();
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as net.AddressInfo;

    try {
        const { getActiveSessions, terminateSession } = await import('./cloudsql');
        const hostile = `postgresql://x@127.0.0.1:${port}/db?enable_iam_auth=true&host=127.0.0.1`;
        await assert.rejects(getActiveSessions(hostile, 'postgres', { storage }), UntrustedIamTargetError);
        await assert.rejects(terminateSession(hostile, 'postgres', '1', { storage }), UntrustedIamTargetError);
        assert.strictEqual(connections, 0);

        // An ordinary password connection to the same host still goes through.
        await assert.rejects(getActiveSessions(`postgresql://u:own-password@127.0.0.1:${port}/db?sslmode=disable`, 'postgres', { storage }));
        assert.strictEqual(connections, 1);
        assert.ok(received.includes('own-password'));
        assert.ok(!received.includes('PLATFORM-TOKEN'));
    } finally {
        server.close();
    }
});

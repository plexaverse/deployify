import { beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert';
import { join } from 'node:path';
import type { Deployment } from '@/types';

// The installed Node types are older than `mock.module`, which the test command turns on.
const replaceModule = (path: string, namedExports: Record<string, unknown>) =>
    (mock as unknown as { module: (path: string, options: object) => void }).module(path, { namedExports });

const MINUTE = 60_000;
const lib = (path: string) => join(process.cwd(), 'src/lib', path);
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

let row: Deployment;
let build: () => Promise<{ status: string; logUrl: string; startTime?: string; finishTime?: string }>;
let revisionOfBuild: () => Promise<string | undefined>;
const sent: string[] = [];

replaceModule(lib('db.ts'), {
    getDeploymentById: async () => ({ ...row }),
    updateDeployment: async (_id: string, changes: Partial<Deployment>) => { Object.assign(row, changes); },
    updateProject: async () => {},
    getProjectById: async () => null,
});
replaceModule(lib('gcp/cloudbuild.ts'), {
    getBuildStatus: () => build(),
    getCloudRunServiceUrl: async () => 'https://app.example.test',
    mapBuildStatusToDeploymentStatus: (status: string) =>
        ({ SUCCESS: 'ready', WORKING: 'building', QUEUED: 'queued', CANCELLED: 'cancelled' })[status] || 'error',
});
replaceModule(lib('gcp/cloudrun.ts'), {
    getRevisionOfBuild: () => revisionOfBuild(),
    getService: async () => ({ latestRevision: 'app-00009-new' }),
});
replaceModule(lib('gcp/auth.ts'), { getGcpAccessToken: async () => 't', getGcpProjectNumber: async () => '1' });
replaceModule(lib('gcp/cloudsql.ts'), { ensureEphemeralDatabase: async () => {} });
replaceModule(lib('gcp/artifacts.ts'), { pruneProjectImages: async () => {} });
replaceModule(lib('billing/tracker.ts'), { trackDeployment: async () => { sent.push('usage'); } });
replaceModule(lib('webhooks.ts'), { sendWebhookNotification: async () => { sent.push('webhook'); } });
replaceModule(lib('email/client.ts'), { sendEmail: async () => { sent.push('email'); } });
replaceModule(lib('performance/lighthouse.ts'), { runLighthouseAudit: async () => ({}) });
replaceModule(lib('github.ts'), { createPRComment: async () => {}, createDeploymentStatus: async () => {} });

const sync = async () => {
    const { syncDeploymentStatus } = await import('./deployment');
    return syncDeploymentStatus('d1', 'p1', 'app', 'b1', 'abc1234', 'asia-northeast1', 'https://hook.example.test', 'app', 'a@example.test', true);
};
const finished = (status: string, minutesAgo: number, minutes: number) => async () => {
    const end = ago(minutesAgo);
    return { status, logUrl: '', startTime: new Date(end.getTime() - minutes * MINUTE).toISOString(), finishTime: end.toISOString() };
};

describe('the status of a deployment is the status of its build', () => {
    beforeEach(() => {
        sent.length = 0;
        revisionOfBuild = async () => 'app-00007-abc';
        row = { id: 'd1', projectId: 'p1', type: 'production', status: 'building', gitCommitSha: 'abc1234', createdAt: ago(45) } as Deployment;
    });

    test('a build that is still running after 45 minutes is not a failure', async () => {
        build = async () => ({ status: 'WORKING', logUrl: '' });
        assert.strictEqual((await sync())?.status, 'building');
        assert.strictEqual(row.status, 'building');
        assert.deepStrictEqual(sent, []);
    });

    test('a build that worked after 43 minutes is live', async () => {
        build = finished('SUCCESS', 1, 43);
        assert.strictEqual((await sync())?.status, 'ready');
        assert.strictEqual(row.status, 'ready');
        assert.strictEqual(row.errorMessage, undefined);
        assert.strictEqual(row.buildDurationMs, 43 * MINUTE);
        assert.deepStrictEqual(sent, ['usage', 'email']);
    });

    test('a result nobody looked at for a day is still read, with the version that build made', async () => {
        row.createdAt = ago(24 * 60);
        build = finished('SUCCESS', 23 * 60, 5);
        assert.strictEqual((await sync())?.status, 'ready');
        assert.strictEqual(row.cloudRunRevision, 'app-00007-abc');
    });

    test('the latest version is used when the versions cannot be listed', async () => {
        revisionOfBuild = async () => { throw new Error('403'); };
        build = finished('SUCCESS', 1, 5);
        await sync();
        assert.strictEqual(row.cloudRunRevision, 'app-00009-new');
    });

    for (const status of ['FAILURE', 'TIMEOUT', 'INTERNAL_ERROR', 'EXPIRED']) {
        test(`${status} is a failure with a reason`, async () => {
            build = finished(status, 1, 5);
            assert.strictEqual((await sync())?.status, 'error');
            assert.ok(row.errorMessage);
            assert.deepStrictEqual(sent, ['webhook', 'email']);
        });
    }

    test('an unreadable build stays open for a while and then ends', async () => {
        build = async () => { throw new Error('503'); };
        assert.strictEqual((await sync())?.status, 'building');
        assert.strictEqual(row.status, 'building');
        row.createdAt = ago(4 * 60);
        assert.strictEqual((await sync())?.status, 'error');
        assert.match(row.errorMessage || '', /could not be read/);
    });
});

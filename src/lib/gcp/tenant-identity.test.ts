import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert';
import { config } from '@/lib/config';
import { generateCloudRunDeployConfig } from './cloudbuild';
import { deleteRuntimeIdentity, prepareRuntimeIdentity, runtimeAccountId, usesOwnIdentity, withBuildAccount } from './tenant-identity';

const KEYS = ['TENANT_IDENTITY_MODE', 'TENANT_IDENTITY_PROJECTS', 'GCP_BUILD_SERVICE_ACCOUNT', 'MOCK_DB', 'GCP_PROJECT_ID'];
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const realFetch = globalThis.fetch;
let calls: { method: string; url: string; body?: string }[] = [];

/** A small stand-in for Google's IAM, Secret Manager and metadata servers. */
function google(answer: (method: string, url: string) => [number, object] | undefined = () => undefined) {
    globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
        const url = String(input), method = init?.method || 'GET';
        const [status, body] = answer(method, url)
            || (url.includes('metadata.google.internal') ? [200, { access_token: 't' }]
                : url.includes('cloudresourcemanager') ? [200, { projectNumber: '42' }]
                    : [200, {}]);
        if (!url.includes('metadata')) calls.push({ method, url, body: init?.body as string });
        return new Response(JSON.stringify(body), { status });
    }) as typeof fetch;
}

beforeEach(() => {
    KEYS.forEach((key) => delete process.env[key]);
    process.env.GCP_PROJECT_ID = config.gcp.projectId || 'plat-project';
    calls = [];
    google();
});
afterEach(() => {
    globalThis.fetch = realFetch;
    for (const key of KEYS) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
});

const secret = (name: string) => `projects/plat-project/secrets/${name}`;
const ownEmail = (id: string) => `${runtimeAccountId(id)}@${process.env.GCP_PROJECT_ID}.iam.gserviceaccount.com`;

describe('without any setting nothing changes', () => {
    test('no account is prepared and no call is made', async () => {
        assert.strictEqual(await prepareRuntimeIdentity('p1', { runtimeSecrets: { A: secret('a') } }, 0), undefined);
        assert.deepStrictEqual(calls, []);
        const build = { steps: [], options: { machineType: 'X' } };
        assert.strictEqual(withBuildAccount(build), build);
    });

    test('the deploy command names an account only when one is given', () => {
        const deploy = (runtimeServiceAccount?: string) => {
            const { steps } = generateCloudRunDeployConfig({
                projectSlug: 'p1', repoFullName: 'o/r', branch: 'main', commitSha: 'abcdef1234', framework: 'nextjs',
                runtimeSecrets: { A: secret('a') }, runtimeServiceAccount,
            }) as { steps: { args: string[] }[] };
            return { args: steps.find((s) => s.args.includes('deploy'))!.args, grants: steps.some((s) => s.args.some((a) => a.includes('COMPUTE_SA'))) };
        };
        assert.ok(!deploy().args.includes('--service-account'));
        assert.ok(deploy().grants);
        const own = deploy('a@b.iam.gserviceaccount.com');
        assert.strictEqual(own.args[own.args.indexOf('--service-account') + 1], 'a@b.iam.gserviceaccount.com');
        assert.ok(!own.grants, 'the shared account gets no access to the secrets');
    });
});

describe('an account per project', () => {
    beforeEach(() => { process.env.TENANT_IDENTITY_MODE = 'per-project'; });

    test('account names fit the rules of Google and differ per project', () => {
        assert.match(runtimeAccountId('proj_ABC'), /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/);
        assert.notStrictEqual(runtimeAccountId('a'), runtimeAccountId('b'));
    });

    test('projects can be moved one at a time', () => {
        assert.ok(usesOwnIdentity('p1'));
        process.env.TENANT_IDENTITY_PROJECTS = 'p2, p3';
        assert.deepStrictEqual(['p1', 'p2', 'p3'].map(usesOwnIdentity), [false, true, true]);
        process.env.TENANT_IDENTITY_PROJECTS = '*';
        assert.ok(usesOwnIdentity('p1'));
    });

    test('creates the account and gives it only its own secrets', async () => {
        const email = await prepareRuntimeIdentity('p1', { runtimeSecrets: { A: secret('a'), B: secret('a') } }, 0);
        assert.strictEqual(email, ownEmail('p1'));
        const set = calls.filter((c) => c.url.endsWith(':setIamPolicy'));
        assert.strictEqual(set.length, 1);
        assert.match(set[0].url, /projects\/plat-project\/secrets\/a:setIamPolicy$/);
        assert.ok(set[0].body!.includes(email!) && set[0].body!.includes('secretAccessor'));
        assert.ok(!calls.some((c) => c.url.includes('cloudresourcemanager')), 'no project-wide role');
    });

    test('an existing account is reused, and the build may use it', async () => {
        process.env.GCP_BUILD_SERVICE_ACCOUNT = 'build@plat-project.iam.gserviceaccount.com';
        google((method, url) => method === 'POST' && url.endsWith('/serviceAccounts') ? [409, {}] : undefined);
        assert.strictEqual(await prepareRuntimeIdentity('p1', {}, 0), ownEmail('p1'));
        const set = calls.find((c) => c.url.includes('/serviceAccounts/') && c.url.endsWith(':setIamPolicy'));
        assert.ok(set!.body!.includes('build@plat-project') && set!.body!.includes('roles/iam.serviceAccountUser'));
    });

    test('a failure stops the deployment and never falls back to the shared account', async () => {
        google((method, url) => method === 'POST' && url.endsWith('/serviceAccounts') ? [403, {}] : undefined);
        await assert.rejects(prepareRuntimeIdentity('p1', {}, 0), /stopped/);
        google((method, url) => url.includes('/secrets/') ? [400, {}] : undefined);
        await assert.rejects(prepareRuntimeIdentity('p1', { runtimeSecrets: { A: secret('a') } }, 0), /stopped/);
    });

    test('a new account that Google does not know yet is tried again', async () => {
        let n = 0;
        google((method, url) => url.endsWith('a:setIamPolicy') && n++ < 2 ? [400, {}] : undefined);
        await prepareRuntimeIdentity('p1', { runtimeSecrets: { A: secret('a') } }, 0);
        assert.strictEqual(n, 3);
    });

    test('a project on Cloud SQL stays on the account its database knows', async () => {
        const email = await prepareRuntimeIdentity('p1', { cloudSqlInstances: ['p:r:i'] }, 0);
        assert.match(email!, /^\d+-compute@developer\.gserviceaccount\.com$/);
        assert.ok(!calls.some((c) => c.url.endsWith('/serviceAccounts')));
    });

    test('the account goes with the project', async () => {
        await deleteRuntimeIdentity('p1');
        assert.deepStrictEqual(calls.map((c) => c.method), ['DELETE']);
        assert.ok(calls[0].url.endsWith(ownEmail('p1')));
        process.env.TENANT_IDENTITY_PROJECTS = 'p2';
        calls = [];
        await deleteRuntimeIdentity('p1');
        assert.deepStrictEqual(calls, []);
    });
});

test('builds can run as their own account', () => {
    process.env.GCP_BUILD_SERVICE_ACCOUNT = 'build@plat-project.iam.gserviceaccount.com';
    const build = withBuildAccount({ steps: [], options: { machineType: 'X' } }) as unknown as { serviceAccount: string; options: object };
    assert.strictEqual(build.serviceAccount, `projects/${process.env.GCP_PROJECT_ID}/serviceAccounts/build@plat-project.iam.gserviceaccount.com`);
    assert.deepStrictEqual(build.options, { machineType: 'X', logging: 'CLOUD_LOGGING_ONLY' });
    assert.deepStrictEqual((withBuildAccount({ steps: [] }) as { options?: object }).options, { logging: 'CLOUD_LOGGING_ONLY' });
});

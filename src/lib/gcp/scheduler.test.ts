import { describe, it, mock, beforeEach, test, before } from 'node:test';
import assert from 'node:assert';
import { Project } from '@/types';

// Mock data
const mockProject: Project = {
    id: 'proj-123',
    teamId: null,
    slug: 'my-project',
    region: 'us-central1',
    userId: 'user-1',
    name: 'My Project',
    repoFullName: 'owner/repo',
    repoUrl: 'https://github.com/owner/repo',
    defaultBranch: 'main',
    framework: 'nextjs',
    buildCommand: 'npm run build',
    installCommand: 'npm install',
    outputDirectory: '.next',
    rootDirectory: '.',
    cloudRunServiceId: 'service-1',
    productionUrl: null,
    customDomain: null,
    createdAt: new Date(),
    updatedAt: new Date(),
};

describe('syncCronJobs', () => {
    // Mocks
    let mockGetGcpAccessToken: ReturnType<typeof mock.fn>;
    let mockGetProjectById: ReturnType<typeof mock.fn>;
    let mockGetService: ReturnType<typeof mock.fn>;
    let mockFetch: ReturnType<typeof mock.fn>;
    let dependencies: Record<string, unknown>;

    let syncCronJobs: typeof import('./scheduler').syncCronJobs;

    before(async () => {
        // Explicitly disable MOCK_DB to ensure the real logic is tested
        delete process.env.MOCK_DB;
        // Set env vars before importing module under test
        process.env.GCP_PROJECT_ID = 'test-gcp-project';
        process.env.GCP_REGION = 'us-central1';
        process.env.GITHUB_CLIENT_ID = 'mock';
        process.env.GITHUB_CLIENT_SECRET = 'mock';
        process.env.GITHUB_WEBHOOK_SECRET = 'mock';
        process.env.JWT_SECRET = 'mock';
        process.env.STRIPE_SECRET_KEY = 'mock';
        process.env.RESEND_API_KEY = 'mock';

        const schedulerModule = await import('./scheduler');
        syncCronJobs = schedulerModule.syncCronJobs;
    });

    beforeEach(() => {
        mockGetGcpAccessToken = mock.fn(async () => 'mock-token');
        mockGetProjectById = mock.fn(async () => mockProject);
        // Default fetch success
        mockFetch = mock.fn(async () => ({
            ok: true,
            json: async () => ({}),
            text: async () => '',
        }));

        // Mock getService
        mockGetService = mock.fn(async () => ({
            name: 'dfy-my-project',
            uri: 'https://dfy-my-project-randomhash.us-central1.run.app',
            latestRevision: 'rev-1'
        }));

        dependencies = {
            getProjectById: mockGetProjectById,
            getGcpAccessToken: mockGetGcpAccessToken,
            fetch: mockFetch,
            getService: mockGetService,
        };
    });

    it('should create new cron jobs', async () => {
        const projectId = 'proj-123';
        const crons = [{ path: '/api/cron1', schedule: '0 0 * * *' }];

        // Mock list jobs (empty initially) - OVERRIDE for first call
        mockFetch.mock.mockImplementationOnce(async () => ({
            ok: true,
            json: async () => ({ jobs: [] }),
            text: async () => '',
        }));

        await syncCronJobs(projectId, crons, dependencies);

        // Verify fetching project
        assert.strictEqual(mockGetProjectById.mock.callCount(), 1);

        // Verify fetching service
        assert.strictEqual(mockGetService.mock.callCount(), 1);

        // Verify listing jobs
        const listCall = mockFetch.mock.calls[0] as unknown as { arguments: [string, RequestInit] };
        assert.match(listCall.arguments[0] as string, /projects\/.*\/locations\/us-central1\/jobs/);

        // Verify creating job
        assert.strictEqual(mockFetch.mock.callCount(), 2);
        const createCall = mockFetch.mock.calls[1] as unknown as { arguments: [string, RequestInit] };
        assert.strictEqual(createCall.arguments[1].method, 'POST');
        const body = JSON.parse(createCall.arguments[1].body as string);
        assert.strictEqual(body.schedule, '0 0 * * *');
        // Verify correct URI from getService mock
        assert.strictEqual(body.httpTarget.uri, 'https://dfy-my-project-randomhash.us-central1.run.app/api/cron1');
    });

    it('should update existing cron jobs', async () => {
        const projectId = 'proj-123';
        const crons = [{ path: '/api/cron1', schedule: '5 * * * *' }];

        const { config } = await import('../config');
        const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID || 'test-gcp-project';

        const crypto = await import('crypto');
        const hash = crypto.createHash('sha256').update('/api/cron1').digest('hex').substring(0, 8);
        const expectedName = `projects/${gcpProjectId}/locations/us-central1/jobs/dfy-my-project-cron-${hash}`;

        // Mock list jobs (one exists)
        mockFetch.mock.mockImplementationOnce(async () => ({
            ok: true,
            json: async () => ({
                jobs: [{
                    name: expectedName,
                    schedule: '0 0 * * *'
                }]
            }),
            text: async () => '',
        }));

        await syncCronJobs(projectId, crons, dependencies);

        // Verify update call (PATCH)
        assert.strictEqual(mockFetch.mock.callCount(), 2);
        const updateCall = mockFetch.mock.calls[1];
        assert.strictEqual((updateCall.arguments[1] as RequestInit).method, 'PATCH');
        const body = JSON.parse((updateCall.arguments[1] as RequestInit).body as string);
        assert.strictEqual(body.schedule, '5 * * * *');
    });

    it('should delete removed cron jobs', async () => {
        const projectId = 'proj-123';
        const crons: { path: string, schedule: string }[] = []; // No crons desired

        const { config } = await import('../config');
        const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID || 'test-gcp-project';

        const existingJobName = `projects/${gcpProjectId}/locations/us-central1/jobs/dfy-my-project-cron-0a1b2c3d`;

        mockFetch.mock.mockImplementationOnce(async () => ({
            ok: true,
            json: async () => ({
                jobs: [{
                    name: existingJobName
                }]
            }),
            text: async () => '',
        }));

        await syncCronJobs(projectId, crons, dependencies);

        // Verify delete call
        assert.strictEqual(mockFetch.mock.callCount(), 2);
        const deleteCall = mockFetch.mock.calls[1];
        assert.strictEqual((deleteCall.arguments[1] as RequestInit).method, 'DELETE');
        assert.strictEqual(deleteCall.arguments[0] as string, `https://cloudscheduler.googleapis.com/v1/${existingJobName}`);
    });

    it('should throw error if service not found', async () => {
        const projectId = 'proj-123';
        const crons = [{ path: '/api/cron1', schedule: '0 0 * * *' }];

        mockGetService.mock.mockImplementation(async () => null);

        await assert.rejects(
            async () => await syncCronJobs(projectId, crons, dependencies),
            { message: /Cloud Run service not found/ }
        );
    });
});

test('listCronJobs', async (t) => {
    // Load module dynamically
    process.env.GCP_PROJECT_ID = 'test-gcp-project';
    process.env.GCP_REGION = 'us-central1';
    const schedulerModule = await import('./scheduler');
    const listCronJobs = schedulerModule.listCronJobs;

    // We can mock global.fetch
    const fetchMock = mock.fn() as unknown as typeof fetch & { mock: { resetCalls: () => void, mockImplementation: (fn: unknown) => void } };
    global.fetch = fetchMock as unknown as typeof fetch;

    t.beforeEach(() => {
        fetchMock.mock.resetCalls();
    });

    await t.test('should return filtered jobs with next run time', async () => {
        const mockJobsResponse = {
            jobs: [
                {
                    name: 'projects/test-gcp-project/locations/us-central1/jobs/dfy-my-slug-cron-0a1b2c3d',
                    schedule: '0 0 * * *', // Daily at midnight
                    timeZone: 'UTC',
                    state: 'ENABLED',
                    httpTarget: {
                        uri: 'https://service.run.app/api/cron/job1',
                        httpMethod: 'GET'
                    },
                    status: {
                        code: 0,
                        lastAttemptTime: '2023-01-01T00:00:00Z'
                    }
                },
                {
                    name: 'projects/test-gcp-project/locations/us-central1/jobs/other-job',
                    schedule: '0 0 * * *',
                    timeZone: 'UTC',
                    state: 'ENABLED'
                }
            ]
        };

        fetchMock.mock.mockImplementation(async () => {
            return {
                ok: true,
                json: async () => mockJobsResponse
            } as unknown as Response;
        });

        const jobs = await listCronJobs('my-slug', 'fake-token');

        assert.strictEqual(jobs.length, 1);
        assert.strictEqual(jobs[0].name, 'dfy-my-slug-cron-0a1b2c3d');
        assert.strictEqual(jobs[0].path, '/api/cron/job1');
        assert.strictEqual(jobs[0].lastRunStatus, 'success');
        assert.ok(jobs[0].nextRunTime);
        assert.strictEqual(jobs[0].nextRunTime instanceof Date, true);
    });

    await t.test('should handle jobs with no status', async () => {
         const mockJobsResponse = {
            jobs: [
                {
                    name: 'projects/test-gcp-project/locations/us-central1/jobs/dfy-my-slug-cron-4e5f6a7b',
                    schedule: '0 0 * * *',
                    timeZone: 'UTC',
                    state: 'ENABLED'
                }
            ]
        };
        fetchMock.mock.mockImplementation(async () => ({
            ok: true,
            json: async () => mockJobsResponse
        } as unknown as Response));

        const jobs = await listCronJobs('my-slug', 'fake-token');
        assert.strictEqual(jobs.length, 1);
        assert.strictEqual(jobs[0].lastRunStatus, 'unknown');
    });
});

test('a job belongs to one project only, also when a slug starts with another slug', async () => {
    const { isJobOfProject } = await import('./scheduler');
    const job = (id: string) => `projects/p/locations/r/jobs/${id}`;
    assert.ok(isJobOfProject(job('dfy-shop-cron-0a1b2c3d'), 'shop'));
    for (const other of ['dfy-shop-cron-eu-cron-0a1b2c3d', 'dfy-shop-eu-cron-0a1b2c3d', 'dfy-shop-cron-deadbeef-cron-0a1b2c3d', 'dfy-shop']) {
        assert.ok(!isJobOfProject(job(other), 'shop'), other);
    }
    assert.ok(isJobOfProject(job('dfy-shop-cron-eu-cron-0a1b2c3d'), 'shop-cron-eu'));
});

import { config } from '@/lib/config';
import { getGcpAccessToken } from '@/lib/gcp/auth';
import { getProductionServiceName, getService } from '@/lib/gcp/cloudrun';
import { Project, CronJobConfig } from '@/types';
import crypto from 'crypto';
import { CronExpressionParser } from 'cron-parser';
import { gcpPath } from '@/lib/gcp/path';

const CLOUD_SCHEDULER_API = 'https://cloudscheduler.googleapis.com/v1';

// From Incoming (UI representation)
export interface CronJob {
    name: string; // The short name (ID)
    schedule: string;
    timeZone: string;
    path: string;
    lastRunStatus: 'success' | 'failure' | 'unknown';
    lastRunTime?: Date;
    nextRunTime?: Date;
    state: 'ENABLED' | 'PAUSED' | 'DISABLED' | 'UPDATE_FAILED' | 'state_unspecified';
}

// Internal interface for creating/updating jobs (from HEAD)
interface SchedulerJobPayload {
    name?: string;
    description?: string;
    schedule: string;
    timeZone?: string;
    httpTarget: {
        uri: string;
        httpMethod: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'OPTIONS' | 'HEAD';
        oidcToken?: {
            serviceAccountEmail: string;
            audience?: string;
        };
    };
}

// Internal interface for parsing GCP responses (from Incoming)
interface GcpSchedulerJob {
    name: string;
    schedule: string;
    timeZone: string;
    state: string;
    httpTarget?: {
        uri: string;
        httpMethod: string;
    };
    status?: {
        code: number;
        message?: string;
        lastAttemptTime?: string;
    };
    userUpdateTime?: string;
}

export interface SchedulerDependencies {
    getProjectById: (id: string) => Promise<Project | null>;
    getGcpAccessToken: () => Promise<string>;
    fetch: typeof fetch;
    getService: typeof getService;
}

/**
 * Whether a job belongs to the project with this slug. The whole name is compared: with only
 * the beginning, project `shop` would also match the jobs of `shop-cron-eu` and delete them.
 */
export function isJobOfProject(jobName: string, slug: string): boolean {
    const jobId = jobName.split('/').pop() || '';
    const prefix = `dfy-${slug}-cron-`;
    return jobId.startsWith(prefix) && /^[0-9a-f]{8}$/.test(jobId.slice(prefix.length));
}

/**
 * List existing Cloud Scheduler jobs of a project
 * Used by syncCronJobs
 */
async function listProjectJobs(
    region: string,
    slug: string,
    accessToken: string,
    fetchFn: typeof fetch
): Promise<GcpSchedulerJob[]> {
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
    const parent = gcpPath`projects/${gcpProjectId}/locations/${region}`;
    const url = `${CLOUD_SCHEDULER_API}/${parent}/jobs`;

    const response = await fetchFn(url, {
        headers: {
            'Authorization': `Bearer ${accessToken}`,
        },
    });

    if (!response.ok) {
        throw new Error(`Failed to list scheduler jobs: ${await response.text()}`);
    }

    const data = await response.json() as { jobs?: GcpSchedulerJob[] };
    const jobs = data.jobs || [];

    return jobs.filter((job) => isJobOfProject(job.name, slug));
}

/**
 * List Cron Jobs for UI (From Incoming)
 */
export async function listCronJobs(slug: string, accessToken: string): Promise<CronJob[]> {
    if (process.env.MOCK_DB === 'true') {
        return [
            {
                name: `dfy-${slug}-cron-mock`,
                schedule: '0 0 * * *',
                timeZone: 'UTC',
                path: '/api/cron/test',
                lastRunStatus: 'success',
                lastRunTime: new Date(),
                nextRunTime: new Date(Date.now() + 24 * 60 * 60 * 1000),
                state: 'ENABLED',
            }
        ];
    }

    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
    const gcpRegion = config.gcp.region || process.env.GCP_REGION || 'asia-south1';
    const parent = gcpPath`projects/${gcpProjectId}/locations/${gcpRegion}`;

    const response = await fetch(`${CLOUD_SCHEDULER_API}/${parent}/jobs`, {
        headers: {
            'Authorization': `Bearer ${accessToken}`,
        },
    });

    if (!response.ok) {
        throw new Error(`Failed to list cron jobs: ${response.statusText}`);
    }

    const data = await response.json();
    const jobs: GcpSchedulerJob[] = data.jobs || [];

    const filtered = jobs.filter((job) => isJobOfProject(job.name, slug));

    return filtered.map((job) => {
        const jobName = job.name.split('/').pop() || '';

        // Extract path from httpTarget URI
        let path = '';
        if (job.httpTarget?.uri) {
            try {
                const url = new URL(job.httpTarget.uri);
                path = url.pathname;
            } catch {
                path = job.httpTarget.uri;
            }
        }

        // Calculate next run time
        let nextRunTime: Date | undefined;
        try {
            const interval = CronExpressionParser.parse(job.schedule, {
                tz: job.timeZone || 'UTC',
            });
            nextRunTime = interval.next().toDate();
        } catch (e) {
            console.warn(`Failed to parse schedule ${job.schedule} for job ${jobName}`, e);
        }

        // Determine last run status
        let lastRunStatus: CronJob['lastRunStatus'] = 'unknown';
        if (job.status) {
            if (job.status.code === 0) {
                lastRunStatus = 'success';
            } else {
                lastRunStatus = 'failure';
            }
        } else {
             // If status is missing, it might have never run
             lastRunStatus = 'unknown';
        }

        return {
            name: jobName,
            schedule: job.schedule,
            timeZone: job.timeZone,
            path,
            lastRunStatus,
            lastRunTime: job.status?.lastAttemptTime ? new Date(job.status.lastAttemptTime) : undefined,
            nextRunTime,
            state: job.state as CronJob['state'],
        };
    });
}

/**
 * Create a new Cloud Scheduler job
 */
async function createSchedulerJob(
    region: string,
    job: SchedulerJobPayload,
    accessToken: string,
    fetchFn: typeof fetch
): Promise<void> {
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
    const parent = gcpPath`projects/${gcpProjectId}/locations/${region}`;
    const url = `${CLOUD_SCHEDULER_API}/${parent}/jobs`;

    const response = await fetchFn(url, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(job),
    });

    if (!response.ok) {
        throw new Error(`Failed to create scheduler job: ${await response.text()}`);
    }
}

/**
 * Update an existing Cloud Scheduler job
 */
async function updateSchedulerJob(
    name: string,
    job: SchedulerJobPayload,
    accessToken: string,
    fetchFn: typeof fetch
): Promise<void> {
    const url = `${CLOUD_SCHEDULER_API}/${name}`;

    const response = await fetchFn(url, {
        method: 'PATCH',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(job),
    });

    if (!response.ok) {
        throw new Error(`Failed to update scheduler job: ${await response.text()}`);
    }
}

/**
 * Delete a Cloud Scheduler job
 */
async function deleteSchedulerJob(
    name: string,
    accessToken: string,
    fetchFn: typeof fetch
): Promise<void> {
    const url = `${CLOUD_SCHEDULER_API}/${name}`;

    const response = await fetchFn(url, {
        method: 'DELETE',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
        },
    });

    if (!response.ok && response.status !== 404) {
        throw new Error(`Failed to delete scheduler job: ${await response.text()}`);
    }
}

/**
 * Sync cron jobs for a project to Cloud Scheduler
 */
export async function syncCronJobs(
    projectId: string,
    crons: CronJobConfig[],
    deps: Partial<SchedulerDependencies> = {}
): Promise<void> {
    if (process.env.MOCK_DB === 'true') {
        return;
    }

    let { getProjectById: _getProjectById } = deps;
    const {
        getGcpAccessToken: _getGcpAccessToken = getGcpAccessToken,
        fetch: _fetch = fetch,
        getService: _getService = getService,
    } = deps;

    if (!_getProjectById) {
        const db = await import('@/lib/db');
        _getProjectById = db.getProjectById;
    }

    const project = await _getProjectById(projectId);
    if (!project) {
        throw new Error(`Project not found: ${projectId}`);
    }

    const accessToken = await _getGcpAccessToken();
    const region = project.region || config.gcp.region;
    const serviceName = getProductionServiceName(project.slug);

    // Fetch service details to get the correct URL
    const service = await _getService(serviceName, accessToken, region);
    if (!service) {
        throw new Error(`Cloud Run service not found: ${serviceName}`);
    }
    const serviceUrl = service.uri;

    const jobPrefix = `dfy-${project.slug}-cron-`;
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
    const locationParent = `${gcpPath`projects/${gcpProjectId}/locations/${region}`}/jobs`;

    // 1. List existing jobs
    const existingJobs = await listProjectJobs(region, project.slug, accessToken, _fetch);
    const existingJobNames = new Set(existingJobs.map((j: GcpSchedulerJob) => j.name));

    // 2. Prepare desired jobs
    const desiredJobs = crons.map(cron => {
        const pathHash = crypto.createHash('sha256').update(cron.path).digest('hex').substring(0, 8);
        const jobId = `${jobPrefix}${pathHash}`;
        const jobName = `${locationParent}/${jobId}`;
        const fullPath = cron.path.startsWith('/') ? cron.path : `/${cron.path}`;

        return {
            name: jobName,
            description: `Cron job for ${project.slug} at ${cron.path}`,
            schedule: cron.schedule,
            timeZone: 'UTC',
            httpTarget: {
                uri: `${serviceUrl}${fullPath}`,
                httpMethod: 'GET' as const,
            }
        };
    });

    const desiredJobNames = new Set(desiredJobs.map(j => j.name));

    // 3. Create or Update jobs
    for (const job of desiredJobs) {
        if (existingJobNames.has(job.name)) {
            await updateSchedulerJob(job.name!, job, accessToken, _fetch);
        } else {
            await createSchedulerJob(region, job, accessToken, _fetch);
        }
    }

    // 4. Delete removed jobs
    for (const existingJob of existingJobs) {
        if (!desiredJobNames.has(existingJob.name)) {
            await deleteSchedulerJob(existingJob.name, accessToken, _fetch);
        }
    }
}

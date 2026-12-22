import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { updateProject, deleteProject, listDeploymentsByProject, getProjectById } from '@/lib/db';
import { checkProjectAccess } from '@/middleware/rbac';
import { securityHeaders } from '@/lib/security';
import { logAuditEvent } from '@/lib/audit';
import { deleteService, getProductionServiceName } from '@/lib/gcp/cloudrun';
import { releaseProjectSlug } from '@/lib/slug-registry';
import { planServiceDeletion, type SkippedService } from '@/lib/gcp/service-ownership';
import { getGcpAccessToken } from '@/lib/gcp/auth';
import { syncCronJobs } from '@/lib/gcp/scheduler';
import { deleteProjectImages } from '@/lib/gcp/artifacts';
import { deleteDomainMapping } from '@/lib/gcp/domains';
import { syncDeploymentStatus } from '@/lib/deployment';
import { getProjectSlugForDeployment, validateRootDirectory, isValidGcpRegion } from '@/lib/utils';
import { checkComputeResourceGate } from '@/lib/billing/compute-gate';
import { CronJobConfig, Project } from '@/types';
import { toPublicProject } from '@/lib/public-project';
import { deleteRuntimeIdentity } from '@/lib/gcp/tenant-identity';


interface RouteParams {
    params: Promise<{ id: string }>;
}

// GET /api/projects/[id] - Get project details
export async function GET(request: NextRequest, { params }: RouteParams) {
    try {
        const session = await getSession();
        const { id } = await params;

        if (!session) {
            return NextResponse.json(
                { error: 'Unauthorized' },
                { status: 401, headers: securityHeaders }
            );
        }

        const access = await checkProjectAccess(session.user.id, id);

        if (!access.allowed) {
            return NextResponse.json(
                { error: access.error },
                { status: access.status, headers: securityHeaders }
            );
        }

        const { project, role } = access;

        // Get recent deployments
        const deployments = await listDeploymentsByProject(id, 5);

        // Sync status for active deployments to ensure data freshness in project overview
        const activeDeployments = deployments.filter(d =>
            d.status === 'queued' || d.status === 'building' || d.status === 'deploying'
        );

        if (activeDeployments.length > 0) {
            const updatedDeployments = await Promise.all(activeDeployments.map(async (d) => {
                if (!d.cloudBuildId) return d;

                const projectSlug = getProjectSlugForDeployment(project, d);

                // Call sync logic
                const updated = await syncDeploymentStatus(
                    d.id,
                    project.id,
                    projectSlug,
                    d.cloudBuildId,
                    d.gitCommitSha,
                    project.region,
                    project.webhookUrl,
                    project.name,
                    session.user.email,
                    project.emailNotifications,
                    project.repoFullName,
                    d.pullRequestNumber,
                    session.accessToken
                );

                return updated || d;
            }));

            // Update the deployments list with fresh data
            updatedDeployments.forEach(updated => {
                 const index = deployments.findIndex(d => d.id === updated.id);
                 if (index !== -1) {
                     deployments[index] = updated;
                 }
            });
        }

        return NextResponse.json(
            { success: true, project: toPublicProject(project), deployments, role },
            { headers: securityHeaders }
        );
    } catch (error) {
        console.error('Error getting project:', error);
        return NextResponse.json(
            { error: 'Failed to get project' },
            { status: 500, headers: securityHeaders }
        );
    }
}

// PATCH /api/projects/[id] - Update project settings
export async function PATCH(request: NextRequest, { params }: RouteParams) {
    try {
        const session = await getSession();
        const { id } = await params;

        if (!session) {
            return NextResponse.json(
                { error: 'Unauthorized' },
                { status: 401, headers: securityHeaders }
            );
        }

        const access = await checkProjectAccess(session.user.id, id);

        if (!access.allowed) {
            return NextResponse.json(
                { error: access.error },
                { status: access.status, headers: securityHeaders }
            );
        }

        if (access.role === 'viewer') {
            return NextResponse.json(
                { error: 'Forbidden: Viewers cannot change project settings' },
                { status: 403, headers: securityHeaders }
            );
        }

        const { project } = access;

        const body = await request.json();

        // Only allow updating specific fields
        const allowedFields = [
            'name',
            'buildCommand',
            'installCommand',
            'outputDirectory',
            'rootDirectory',
            'customDomain',
            'region',
            'buildTimeout',
            'webhookUrl',
            'resources',
            'autodeployBranches',
            'branchEnvironments',
            'emailNotifications',
            'autoDeployPrs',
            'framework',
            'crons',
        ];

        const updates: Record<string, unknown> = {};
        for (const field of allowedFields) {
            if (body[field] !== undefined) {
                updates[field] = body[field];
            }
        }

        // Validate rootDirectory
        if (updates.rootDirectory !== undefined) {
            const rootDirValidation = validateRootDirectory(updates.rootDirectory);
            if (!rootDirValidation.valid) {
                return NextResponse.json(
                    { error: rootDirValidation.error },
                    { status: 400, headers: securityHeaders }
                );
            }
        }

        // Validate region. It is interpolated into GCP resource paths and run.app
        // hostnames, so it must never be a free-form string.
        if (updates.region !== undefined && !isValidGcpRegion(updates.region)) {
            return NextResponse.json(
                { error: 'Invalid region' },
                { status: 400, headers: securityHeaders }
            );
        }

        // Validate buildTimeout
        if (updates.buildTimeout !== undefined) {
            // An empty value clears the override so builds fall back to the platform default.
            if (updates.buildTimeout === null || updates.buildTimeout === '') {
                updates.buildTimeout = null;
            } else {
                const timeout = Number(updates.buildTimeout);
                // Upper bound matters as much as the lower one: builds are billed per minute
                // against the platform's own Cloud Build quota, and the usage caps count builds,
                // not build minutes. Without a ceiling a tenant sets 86400 and runs 24-hour
                // builds for free. MAX_BUILD_TIMEOUT_SECONDS raises it for a specific deployment.
                const maxTimeout = Number(process.env.MAX_BUILD_TIMEOUT_SECONDS || 3600);
                if (isNaN(timeout) || timeout <= 0 || timeout > maxTimeout) {
                    return NextResponse.json(
                        { error: `Build timeout must be a positive number of seconds, at most ${maxTimeout}` },
                        { status: 400, headers: securityHeaders }
                    );
                }
                updates.buildTimeout = timeout;
            }
        }

        // Validate autodeployBranches
        if (updates.autodeployBranches !== undefined) {
            const branches = updates.autodeployBranches;
            if (!Array.isArray(branches) || !branches.every(b => typeof b === 'string')) {
                return NextResponse.json(
                    { error: 'autodeployBranches must be an array of strings' },
                    { status: 400, headers: securityHeaders }
                );
            }
        }

        // Validate resources
        if (updates.resources) {
            const resources = updates.resources as {
                cpu?: number | string;
                memory?: string;
                minInstances?: number | string;
                maxInstances?: number | string;
            };
            const validCpus = [1, 2, 4];
            const validMemory = ['256Mi', '512Mi', '1Gi', '2Gi', '4Gi'];

            if (resources.cpu && !validCpus.includes(Number(resources.cpu))) {
                return NextResponse.json(
                    { error: 'Invalid CPU value. Must be 1, 2, 4.' },
                    { status: 400, headers: securityHeaders }
                );
            }

            if (resources.memory && !validMemory.includes(resources.memory)) {
                return NextResponse.json(
                    { error: 'Invalid memory value.' },
                    { status: 400, headers: securityHeaders }
                );
            }

            if (resources.minInstances !== undefined) {
                const min = Number(resources.minInstances);
                if (isNaN(min) || min < 0) {
                    return NextResponse.json(
                        { error: 'Min instances must be 0 or greater.' },
                        { status: 400, headers: securityHeaders }
                    );
                }
            }

            if (resources.maxInstances !== undefined) {
                const max = Number(resources.maxInstances);
                const min = resources.minInstances !== undefined ? Number(resources.minInstances) : (project.resources?.minInstances || 0);

                if (isNaN(max) || max <= 0) {
                    return NextResponse.json(
                        { error: 'Max instances must be greater than 0.' },
                        { status: 400, headers: securityHeaders }
                    );
                }

                if (max < min) {
                    return NextResponse.json(
                        { error: 'Max instances cannot be less than min instances.' },
                        { status: 400, headers: securityHeaders }
                    );
                }
            }

            // cpu and memory are allowlisted above, but the instance counts had no upper
            // bound at all, so any tenant could pin an arbitrary number of always-on
            // instances in the ONE GCP project every tenant shares. Plan caps, off by
            // default (COMPUTE_LIMIT_MODE=audit logs and allows). Never throws; a value
            // at or below what is already stored is always allowed.
            const gate = await checkComputeResourceGate({
                ownerUserId: project.userId,
                requested: resources,
                current: project.resources,
            });
            if (gate.blocked) {
                return NextResponse.json(
                    { error: gate.message },
                    { status: gate.status || 400, headers: securityHeaders }
                );
            }
        }

        await updateProject(id, updates);

        // Sync cron jobs if updated
        if (updates.crons) {
            try {
                const crons = updates.crons as CronJobConfig[];
                await syncCronJobs(project.id, crons);
            } catch (cronError) {
                console.error('Failed to sync cron jobs:', cronError);

                // Revert DB changes to ensure consistency between DB and GCP
                // We revert all fields that were updated in this request
                const revertUpdates: Record<string, unknown> = {};
                // access.project contains the original state before updateProject was called
                for (const key in updates) {
                    revertUpdates[key] = project[key as keyof Project];
                }

                try {
                    await updateProject(id, revertUpdates);
                } catch (revertError) {
                    console.error('CRITICAL: Failed to revert project updates:', revertError);
                    // At this point we are in an inconsistent state, but we must still inform the user
                }

                return NextResponse.json(
                    { error: `Failed to sync cron jobs: ${cronError instanceof Error ? cronError.message : 'Unknown error'}` },
                    { status: 500, headers: securityHeaders }
                );
            }
        }

        await logAuditEvent(
            project.teamId || null,
            session.user.id,
            'project.updated',
            {
                projectId: project.id,
                updates: Object.keys(updates)
            }
        );

        const updatedProject = await getProjectById(id);

        return NextResponse.json(
            { success: true, project: toPublicProject(updatedProject) },
            { headers: securityHeaders }
        );
    } catch (error) {
        console.error('Error updating project:', error);
        return NextResponse.json(
            { error: 'Failed to update project' },
            { status: 500, headers: securityHeaders }
        );
    }
}

// DELETE /api/projects/[id] - Delete project
export async function DELETE(request: NextRequest, { params }: RouteParams) {
    try {
        const session = await getSession();
        const { id } = await params;

        if (!session) {
            return NextResponse.json(
                { error: 'Unauthorized' },
                { status: 401, headers: securityHeaders }
            );
        }

        const access = await checkProjectAccess(session.user.id, id);

        if (!access.allowed) {
            return NextResponse.json(
                { error: access.error },
                { status: access.status, headers: securityHeaders }
            );
        }

        if (access.role !== 'owner' && access.role !== 'admin') {
            return NextResponse.json(
                { error: 'Forbidden: Only owners and admins can delete projects' },
                { status: 403, headers: securityHeaders }
            );
        }

        // 1. Identify and delete Cloud Run services and Artifact Registry images
        //
        // All tenants share one GCP project and services are named `dfy-<slug>` with no
        // tenant qualifier, while slug uniqueness is only enforced per-user. So we never
        // list-by-prefix here: we delete the exact names THIS project's own deployment
        // records prove it created, and only those a slug-contention check clears.
        let skippedServices: SkippedService[] = [];
        try {
            const accessToken = await getGcpAccessToken();
            const region = access.project.region;

            const deployments = await listDeploymentsByProject(access.project.id, 1000);
            const plan = await planServiceDeletion(access.project, deployments);
            skippedServices = plan.skipped;

            if (plan.skipped.length > 0) {
                console.warn(
                    `[ProjectDelete] Left ${plan.skipped.length} Cloud Run service(s) in place for project ${access.project.id} (ambiguous ownership):`,
                    plan.skipped
                );
            }

            // Delete Artifact Registry images (all versions) for the production package.
            // Same shared-namespace hazard, so only when the production name cleared.
            const productionServiceName = getProductionServiceName(access.project.slug);
            if (plan.deletable.includes(productionServiceName)) {
                await deleteProjectImages(productionServiceName, region);
            }

            for (const serviceName of plan.deletable) {
                await deleteService(serviceName, accessToken, region);
            }
            if (plan.skipped.length === 0) await deleteRuntimeIdentity(access.project.id);
        } catch (cleanupError) {
            console.error('Failed to cleanup GCP resources:', cleanupError);
            // We continue even if cleanup fails to ensure the project is deleted from DB
        }

        // 2. Cleanup Cron Jobs
        try {
            // Sync with empty list to delete all jobs
            await syncCronJobs(access.project.id, []);
        } catch (cronError) {
            console.error('Failed to cleanup cron jobs:', cronError);
        }

        // 3. Cleanup Domains
        if (access.project.domains && access.project.domains.length > 0) {
            try {
                await Promise.all(
                    access.project.domains.map((d) => deleteDomainMapping(d.domain))
                );
            } catch (domainError) {
                console.error('Failed to cleanup domains:', domainError);
            }
        }

        // 4. Delete project and all associated data from DB
        await deleteProject(id);

        // Free the global slug reservation so the name can be reused, as it can today.
        await releaseProjectSlug(access.project.slug);

        await logAuditEvent(
            access.project.teamId || null,
            session.user.id,
            'project.deleted',
            {
                projectId: id,
                name: access.project.name,
                ...(skippedServices.length > 0 ? { skippedServices } : {})
            }
        );

        return NextResponse.json(
            { success: true },
            { headers: securityHeaders }
        );
    } catch (error) {
        console.error('Error deleting project:', error);
        return NextResponse.json(
            { error: 'Failed to delete project' },
            { status: 500, headers: securityHeaders }
        );
    }
}

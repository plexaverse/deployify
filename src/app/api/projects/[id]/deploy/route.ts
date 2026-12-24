import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getDeploymentById, createDeployment, updateDeployment, getEnvVarsForDeployment, getMigrationsForDeployment } from '@/lib/db';
import { checkProjectAccess } from '@/middleware/rbac';
import { checkUsageLimits } from '@/lib/billing/caps';
import { securityHeaders } from '@/lib/security';
import { getBranchLatestCommit } from '@/lib/github';
import { validateWithWorkingToken } from '@/lib/github/validator';
import { parseRepoFullName, getProjectSlugForDeployment, generateServiceName } from '@/lib/utils';
import { isRunningOnGCP, getGcpAccessToken } from '@/lib/gcp/auth';
import { checkServiceClaim, SERVICE_CLAIM_ERROR } from '@/lib/gcp/service-claim';
import { generateCloudRunDeployConfig, submitCloudBuild, cancelBuild } from '@/lib/gcp/cloudbuild';
import { logAuditEvent } from '@/lib/audit';
import { decrypt } from '@/lib/crypto';
import { pollBuildStatus, simulateDeployment } from '@/lib/deployment';
import { sendWebhookNotification } from '@/lib/webhooks';
import { findSlugSquatConflict } from '@/lib/slug-registry';
import { abortIfSuperseded, supersedeActiveDeployments, SUPERSEDED_MESSAGE } from '@/lib/deploy-concurrency';
import { prepareRuntimeIdentity } from '@/lib/gcp/tenant-identity';
import { GITHUB_SIGN_IN_NEEDED } from '@/lib/action-feedback';
import type { Project } from '@/types';

interface RouteParams {
    params: Promise<{ id: string }>;
}

/** The GitHub token saved on the project. A token that cannot be read counts as none. */
function storedGitToken(project: Project): string | undefined {
    if (!project.githubToken) return undefined;
    try {
        return decrypt(project.githubToken);
    } catch (error) {
        console.error(`Could not read the GitHub token saved on project ${project.id}:`, error);
        return undefined;
    }
}

// POST /api/projects/[id]/deploy - Trigger manual deployment
export async function POST(request: NextRequest, { params }: RouteParams) {
    // Held outside the try so the catch can finish the record off. Without this a throw
    // after createDeployment (resolving env vars, generating the build config, submitting
    // to Cloud Build) left the deployment stuck on 'queued' forever while the caller got a
    // generic 500 - the deployment looked like it never triggered, and the real reason
    // (e.g. "Failed to decrypt secret X") only existed in the server log.
    let createdDeploymentId: string | null = null;

    try {
        const session = await getSession();
        const { id } = await params;

        if (!session) {
            return NextResponse.json(
                { error: 'Unauthorized' },
                { status: 401, headers: securityHeaders }
            );
        }

        // Check project access
        const access = await checkProjectAccess(session.user.id, id);

        if (!access.allowed) {
            return NextResponse.json(
                { error: access.error },
                { status: access.status, headers: securityHeaders }
            );
        }

        if (access.role === 'viewer') {
            return NextResponse.json(
                { error: 'Forbidden: Viewers cannot trigger deployments' },
                { status: 403, headers: securityHeaders }
            );
        }

        const { project } = access;

        // Slugs written before global uniqueness was enforced can still collide, and the
        // Cloud Run service name dfy-<slug> is shared. Refuse to let a newer project
        // deploy over the service the older project owns. Inert unless
        // PROJECT_SLUG_RESOLUTION_MODE=oldest-wins.
        const squat = await findSlugSquatConflict(project.id, project.slug);
        if (squat) {
            return NextResponse.json(
                { error: `Forbidden: the name "${project.slug}" is already in use by another project. Please rename this project before deploying.` },
                { status: 403, headers: securityHeaders }
            );
        }

        // Check usage limits
        const { withinLimits, limitType } = await checkUsageLimits(session.user.id);
        if (!withinLimits) {
            return NextResponse.json(
                { error: `Usage limit exceeded: ${limitType}. Please upgrade your plan.` },
                { status: 403, headers: securityHeaders }
            );
        }

        // Get latest commit info from GitHub
        const { owner, repo } = parseRepoFullName(project.repoFullName);

        // Run pre-flight checks
        // The project keeps the token of its creator's latest sign-in. It stands in for this
        // session's own token only for that same person: anyone else must have their own access.
        const { validation, accessToken: gitHubToken } = await validateWithWorkingToken(
            [session.accessToken, project.userId === session.user.id ? storedGitToken(project) : undefined],
            owner,
            repo,
            project.framework,
            project.rootDirectory
        );

        if (!validation.valid) {
            return NextResponse.json(
                {
                    error: validation.error || 'Repository validation failed',
                    ...(validation.tokenRejected ? { code: GITHUB_SIGN_IN_NEEDED } : {}),
                },
                { status: 400, headers: securityHeaders }
            );
        }

        // Parse request body for branch override
        let branch = project.defaultBranch;
        let force = false;
        try {
            const body = await request.json();
            if (body && body.branch) {
                branch = body.branch;
            }
            if (body && body.force) {
                force = !!body.force;
            }
        } catch {
            // Body might be empty or not JSON, just use default branch
        }

        let commitSha: string;
        let commitMessage: string;
        let commitAuthor: string;

        try {
            const latestCommit = await getBranchLatestCommit(
                gitHubToken,
                owner,
                repo,
                branch
            );
            commitSha = latestCommit.sha;
            commitMessage = latestCommit.message;
            commitAuthor = latestCommit.author;
        } catch (e) {
            console.error('Could not fetch latest commit:', e);
            return NextResponse.json(
                { error: 'Failed to fetch latest commit from GitHub. Please ensure you have access to this repository.' },
                { status: 400, headers: securityHeaders }
            );
        }

        // Determine deployment type
        const isDefaultBranch = branch === project.defaultBranch;
        const deploymentType = isDefaultBranch ? 'production' : 'branch';

        // Create deployment record
        const deployment = await createDeployment({
            projectId: project.id,
            type: deploymentType,
            status: 'queued',
            gitBranch: branch,
            gitCommitSha: commitSha,
            gitCommitMessage: commitMessage,
            gitCommitAuthor: commitAuthor,
        });
        createdDeploymentId = deployment.id;

        // Log audit event
        await logAuditEvent(
            project.teamId || null,
            session.user.id,
            'deployment.created',
            {
                projectId: project.id,
                deploymentId: deployment.id,
                gitCommitSha: commitSha,
                gitBranch: branch
            }
        );

        // Every production build of this project deploys to the same Cloud Run service and
        // ends with `update-traffic --to-latest`, so two builds in flight are a traffic race
        // the older commit can win. Cancel the ones this deployment supersedes.
        // Inert unless DEPLOY_CONCURRENCY_MODE=supersede.
        const concurrency = await supersedeActiveDeployments(project, deployment);
        if (concurrency.blocked) {
            await updateDeployment(deployment.id, {
                status: 'cancelled',
                errorMessage: SUPERSEDED_MESSAGE,
            });
            // Same 201 + { deployment, message } shape the callers already parse
            // (src/app/new/page.tsx reads data.deployment; the store only checks response.ok).
            return NextResponse.json(
                {
                    deployment: { ...deployment, status: 'cancelled' as const, errorMessage: SUPERSEDED_MESSAGE },
                    message: 'A newer deployment for this project is already in progress.',
                },
                { status: 201, headers: securityHeaders }
            );
        }

        // Check if running on GCP - use real Cloud Build
        if (isRunningOnGCP()) {
            try {
                // Determine env target based on branch
                let envTarget: 'production' | 'preview' = isDefaultBranch ? 'production' : 'preview';
                if (project.branchEnvironments) {
                    const branchEnv = project.branchEnvironments.find(be => be.branch === branch);
                    if (branchEnv) {
                        envTarget = branchEnv.envTarget;
                    }
                }

                // Extract environment variables by target
                const { buildEnvVars, runtimeEnvVars, runtimeSecrets, cloudSqlInstances, needsVpc, vpcNetwork, vpcSubnet } = await getEnvVarsForDeployment(project, envTarget, {
                    branch,
                });

                // Extract automated migration tasks
                const migrations = await getMigrationsForDeployment(project, envTarget, {
                    branch,
                });

                // Determine project slug for deployment
                const projectSlug = getProjectSlugForDeployment(project, deployment);

                // SECURITY: `gcloud run deploy` is create-or-update, and the service name is a
                // pure function of tenant-supplied text, so a colliding name silently overwrites
                // another tenant's running service. Refuse if this name is already owned.
                const serviceClaim = await checkServiceClaim(
                    generateServiceName(projectSlug),
                    project.id,
                    await getGcpAccessToken(),
                    project.region
                );
                if (!serviceClaim.allowed) {
                    await updateDeployment(deployment.id, {
                        status: 'error',
                        errorMessage: SERVICE_CLAIM_ERROR,
                    });
                    return NextResponse.json(
                        { error: SERVICE_CLAIM_ERROR },
                        { status: 409, headers: securityHeaders }
                    );
                }

                // Generate Cloud Build config
                const buildConfig = generateCloudRunDeployConfig({
                    projectSlug: projectSlug,
                    deployifyProjectId: project.id,
                    runtimeServiceAccount: await prepareRuntimeIdentity(project.id, { runtimeSecrets, cloudSqlInstances }),
                    repoFullName: project.repoFullName,
                    branch: branch,
                    commitSha: commitSha,
                    buildEnvVars,
                    runtimeEnvVars,
                    runtimeSecrets,
                    migrations,
                    cloudSqlInstances,
                    needsVpc,
                    vpcNetwork,
                    vpcSubnet,
                    gitToken: gitHubToken,
                    projectRegion: project.region, // Use project's selected region
                    framework: project.framework,
                    buildCommand: project.buildCommand,
                    installCommand: project.installCommand,
                    outputDirectory: project.outputDirectory,
                    buildTimeout: project.buildTimeout,
                    healthCheckPath: project.healthCheckPath,
                    resources: project.resources,
                    rootDirectory: project.rootDirectory,
                    force,
                });

                // Submit to Cloud Build with project region
                const { buildId, logUrl } = await submitCloudBuild(buildConfig, project.region);

                // A rival deployment can have superseded this row while we were reading
                // secrets and submitting. Do not resurrect it by writing 'building' over
                // its 'cancelled'. Inert unless DEPLOY_CONCURRENCY_MODE=supersede.
                if (await abortIfSuperseded(deployment.id, buildId, project.region)) {
                    return NextResponse.json(
                        {
                            deployment: { ...deployment, status: 'cancelled' as const, errorMessage: SUPERSEDED_MESSAGE, cloudBuildId: buildId },
                            message: 'A newer deployment for this project superseded this build.',
                        },
                        { status: 201, headers: securityHeaders }
                    );
                }

                // Update deployment with build info
                await updateDeployment(deployment.id, {
                    status: 'building',
                    cloudBuildId: buildId,
                    buildLogs: [logUrl],
                });

                // Start polling for build status with project region
                pollBuildStatus(
                    deployment.id,
                    project.id,
                    projectSlug,
                    buildId,
                    commitSha,
                    project.region,
                    project.webhookUrl,
                    project.name,
                    session.user.email,
                    project.emailNotifications,
                    project.repoFullName,
                    undefined,
                    gitHubToken
                );

                return NextResponse.json(
                    {
                        deployment: { ...deployment, cloudBuildId: buildId, buildLogs: [logUrl] },
                        message: 'Cloud Build triggered successfully.',
                    },
                    { status: 201, headers: securityHeaders }
                );
            } catch (buildError) {
                console.error('Cloud Build error:', buildError);
                const errorMessage = buildError instanceof Error ? buildError.message : 'Cloud Build failed';
                await updateDeployment(deployment.id, {
                    status: 'error',
                    errorMessage: errorMessage,
                });

                if (project.webhookUrl) {
                    const message = `🚨 **Build Trigger Failed** for project **${project.name}**\n\nError: ${errorMessage}`;
                    await sendWebhookNotification(project.webhookUrl, {
                        content: message,
                        text: message,
                    });
                }

                return NextResponse.json(
                    {
                        deployment,
                        error: 'Failed to trigger Cloud Build',
                        message: buildError instanceof Error ? buildError.message : 'Unknown error',
                    },
                    { status: 500, headers: securityHeaders }
                );
            }
        } else {
            // Determine project slug for simulation
            const projectSlug = getProjectSlugForDeployment(project, deployment);

            // Local development - use simulation
            simulateDeployment(
                deployment.id,
                project.id,
                projectSlug,
                project.name,
                session.user.email,
                project.emailNotifications
            );

            return NextResponse.json(
                {
                    deployment,
                    message: 'Deployment simulation triggered (local dev mode). Deploy to Cloud Run for real builds.',
                },
                { status: 201, headers: securityHeaders }
            );
        }
    } catch (error) {
        console.error('Error triggering deployment:', error);

        const message = error instanceof Error ? error.message : 'Failed to trigger deployment';

        // Mirror what the GitHub webhook path already does: close the record out with the
        // real reason instead of leaving it queued. This is the project's own owner/member
        // looking at their own deployment, so the message is theirs to see.
        if (createdDeploymentId) {
            try {
                await updateDeployment(createdDeploymentId, {
                    status: 'error',
                    errorMessage: message,
                });
            } catch (updateError) {
                console.error('Also failed to mark the deployment as errored:', updateError);
            }
        }

        return NextResponse.json(
            { error: message, deploymentId: createdDeploymentId ?? undefined },
            { status: 500, headers: securityHeaders }
        );
    }
}

// DELETE /api/projects/[id]/deploy?deploymentId=... - Cancel deployment
export async function DELETE(request: NextRequest, { params }: RouteParams) {
    try {
        const session = await getSession();
        const { id } = await params;
        const deploymentId = request.nextUrl.searchParams.get('deploymentId');

        if (!session) {
            return NextResponse.json(
                { error: 'Unauthorized' },
                { status: 401, headers: securityHeaders }
            );
        }

        if (!deploymentId) {
            return NextResponse.json(
                { error: 'Deployment ID required' },
                { status: 400, headers: securityHeaders }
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
                { error: 'Forbidden: Viewers cannot cancel deployments' },
                { status: 403, headers: securityHeaders }
            );
        }

        const { project } = access;

        const deployment = await getDeploymentById(deploymentId);
        if (!deployment || deployment.projectId !== id) {
            return NextResponse.json(
                { error: 'Deployment not found' },
                { status: 404, headers: securityHeaders }
            );
        }

        if (deployment.status !== 'queued' && deployment.status !== 'building') {
            return NextResponse.json(
                { error: 'Cannot cancel completed deployment' },
                { status: 400, headers: securityHeaders }
            );
        }

        // Update status in DB first to stop polling loops
        await updateDeployment(deploymentId, {
            status: 'cancelled',
            errorMessage: 'Cancelled by user',
            updatedAt: new Date()
        });

        if (isRunningOnGCP() && deployment.cloudBuildId) {
            try {
                await cancelBuild(deployment.cloudBuildId, project.region);
            } catch (e) {
                console.error(`[Cancellation] Failed to cancel Cloud Build ${deployment.cloudBuildId}:`, e);
                // We already updated the DB status to cancelled, which is the most important for the UI
            }
        }

        await logAuditEvent(
            project.teamId || null,
            session.user.id,
            'deployment.cancelled',
            {
                projectId: project.id,
                deploymentId: deployment.id,
                cloudBuildId: deployment.cloudBuildId
            }
        );

        return NextResponse.json(
            { success: true, message: 'Deployment cancelled successfully' },
            { status: 200, headers: securityHeaders }
        );

    } catch (error) {
        console.error('Error cancelling deployment:', error);
        return NextResponse.json(
            { error: 'Failed to cancel deployment' },
            { status: 500, headers: securityHeaders }
        );
    }
}


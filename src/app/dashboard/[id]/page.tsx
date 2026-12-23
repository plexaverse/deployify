'use client';

import Link from 'next/link';
import { GitBranch, Zap } from 'lucide-react';
import { DeploymentDialogs, DeploymentTable, canRollBack, useDeploymentActions } from '@/components/DeploymentTable';
import { EmptyState } from '@/components/EmptyState';
import { Chip, Dot, Eyebrow, KeyRow, PageBody, PageHead, Panel, PanelTitle } from '@/components/kit';
import { ProjectPending, useProject } from '@/components/ProjectState';
import { ResourceAdvisor } from '@/components/ResourceAdvisor';
import { WebVitals } from '@/components/WebVitals';
import { Button, buttonVariants } from '@/components/ui/button';
import { ago, commitTitle, deploymentStatus, hostOf, isRunning, shortSha } from '@/lib/deployment-view';
import { useStore } from '@/store';
import type { Project, StorageConfig } from '@/types';
import { cityOf } from '@/lib/regions';
import { storageTypeName } from '@/lib/storage-types';

const FRAMEWORKS: Record<string, string> = { nextjs: 'Next.js', vite: 'Vite', astro: 'Astro', remix: 'Remix', docker: 'Docker' };

export default function ProjectDetailPage() {
    const project = useProject();
    const { currentDeployments: deployments, errorCount, isRedeploying, setSelectedLogsId } = useStore();
    const { redeploy, askRollback } = useDeploymentActions(project?.id);

    if (!project) return <ProjectPending />;

    const production = deployments.filter((d) => d.type === 'production');
    const latest = production[0];
    const status = deploymentStatus(latest?.status);
    const measured = deployments.find((d) => d.performanceMetrics);
    // Offering the version before the newest one, because the newest is what is running.
    const previous = production.filter(canRollBack).find((d) => d.id !== production.find((p) => p.status === 'ready')?.id);

    const headline = !latest
        ? 'Not deployed yet.'
        : isRunning(latest) ? 'A new version is on its way.'
            : latest.status === 'error' ? 'The last deploy failed.'
                : project.productionUrl ? 'Production is live.' : `${status.label}.`;

    return (
        <PageBody>
            <PageHead
                label="Overview"
                title={`${project.name}.`}
                lead={
                    <a href={project.repoUrl} target="_blank" rel="noopener noreferrer" className="hover:text-[var(--foreground)]">
                        {project.repoFullName}, branch {project.defaultBranch}
                    </a>
                }
            />

            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                <div className="grid min-w-0 gap-5">
                    <Panel tone="night" className="grid gap-8 pb-20 sm:pb-28">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <Eyebrow>Production</Eyebrow>
                            <Chip tone={status.tone} pulse={status.pulse}>{status.label}</Chip>
                        </div>
                        <div className="grid gap-3">
                            <h2 className="text-3xl font-extrabold sm:text-[2.5rem] sm:leading-tight">{headline}</h2>
                            {project.productionUrl ? (
                                <a href={project.productionUrl} target="_blank" rel="noopener noreferrer" className="w-fit max-w-full truncate text-lg text-[var(--primary)] hover:underline">
                                    {project.customDomain || hostOf(project.productionUrl)}
                                </a>
                            ) : (
                                <p className="text-lg text-[var(--muted-foreground)]">Push to {project.defaultBranch}, or press Deploy.</p>
                            )}
                            {latest && (
                                <p className="text-[var(--muted-foreground)]">
                                    {commitTitle(latest)}
                                    <span className="ml-3 whitespace-nowrap font-mono text-sm">{shortSha(latest)} · {ago(latest.createdAt)}</span>
                                </p>
                            )}
                        </div>
                        <div className="flex flex-wrap gap-3">
                            {project.productionUrl && (
                                <a href={project.productionUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({})}>Open the site</a>
                            )}
                            <Button variant={project.productionUrl ? 'secondary' : 'primary'} onClick={() => redeploy(false)} loading={isRedeploying}>
                                {latest ? 'Redeploy' : 'Deploy'}
                            </Button>
                            {previous && <Button variant="secondary" onClick={() => askRollback(previous.id)}>Roll back</Button>}
                            {latest && (isRunning(latest) || latest.status === 'error') && (
                                <Button variant="secondary" onClick={() => setSelectedLogsId(latest.id)}>Build log</Button>
                            )}
                            {latest && (
                                <Button variant="ghost" onClick={() => redeploy(true)} disabled={isRedeploying} title="Build from the start, without the saved cache">
                                    Redeploy without cache
                                </Button>
                            )}
                        </div>
                    </Panel>

                    {deployments.length === 0 ? (
                        <EmptyState
                            title="No deploys yet"
                            icon={GitBranch}
                            description={<>Push to <code className="font-mono text-[var(--foreground)]">{project.defaultBranch}</code> and the first build starts by itself.</>}
                        />
                    ) : (
                        <Panel>
                            <PanelTitle
                                className="mb-6"
                                action={<Link href={`/dashboard/${project.id}/deployments`} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>See all</Link>}
                            >
                                Deploy history
                            </PanelTitle>
                            <DeploymentTable deployments={deployments.slice(0, 5)} projectId={project.id} />
                        </Panel>
                    )}

                    <ResourceAdvisor projectId={project.id} />
                </div>

                <div className="grid min-w-0 gap-5 sm:grid-cols-2 lg:grid-cols-1">
                    <WebVitals metrics={measured?.performanceMetrics} />
                    {!!project.storageConfigs?.length && <Databases project={project} storages={project.storageConfigs} />}
                    <Panel>
                        <PanelTitle>Settings in use</PanelTitle>
                        <div className="mt-6 grid gap-3">
                            <KeyRow name="Framework">{FRAMEWORKS[project.framework] || project.framework}</KeyRow>
                            <KeyRow name="Region">{project.region ? cityOf(project.region) : 'Default'}</KeyRow>
                            <KeyRow name="Pull requests">{project.autoDeployPrs === false ? 'Off' : 'Get a preview'}</KeyRow>
                            <KeyRow name="Firewall">{project.cloudArmorEnabled ? 'On' : 'Off'}</KeyRow>
                            {errorCount !== null && <KeyRow name="Errors, 24 hours">{errorCount}</KeyRow>}
                        </div>
                        <Link href={`/dashboard/${project.id}/settings`} className={buttonVariants({ variant: 'secondary', className: 'mt-6 w-full' })}>Change settings</Link>
                    </Panel>
                </div>
            </div>

            <DeploymentDialogs projectId={project.id} />
        </PageBody>
    );
}

const HEALTH = {
    healthy: { tone: 'live', text: '' },
    degraded: { tone: 'warn', text: 'Slow' },
    unhealthy: { tone: 'error', text: 'Not answering' },
    provisioning: { tone: 'info', text: 'Being set up' },
    unknown: { tone: 'idle', text: 'Not checked yet' },
} as const;

function Databases({ project, storages }: { project: Project; storages: StorageConfig[] }) {
    return (
        <Panel tone="blue">
            <PanelTitle>Databases</PanelTitle>
            <ul className="mt-6 grid gap-4">
                {storages.slice(0, 4).map((storage) => {
                    const health = storage.metadata?.health as { status?: string; latency?: number } | undefined;
                    const key = health?.status || (storage.status === 'provisioning' ? 'provisioning' : 'unknown');
                    const view = HEALTH[key as keyof typeof HEALTH] || HEALTH.unknown;
                    return (
                        <li key={storage.id} className="flex items-center gap-3">
                            <Dot tone={view.tone} pulse={key === 'provisioning'} />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate font-semibold">{storage.name}</span>
                                <span className="block truncate text-sm text-[var(--muted-foreground)]">{storageTypeName(storage.type)}</span>
                            </span>
                            <span className="shrink-0 text-sm text-[var(--muted-foreground)]">
                                {view.text || (health?.latency !== undefined && <span className="tabular-nums">{health.latency} ms</span>)}
                            </span>
                        </li>
                    );
                })}
            </ul>
            <Link href={`/dashboard/${project.id}/storage`} className={buttonVariants({ variant: 'secondary', className: 'mt-6 w-full gap-2' })}>
                <Zap className="h-4 w-4" aria-hidden="true" />
                {storages.length > 4 ? `See all ${storages.length}` : 'Open databases'}
            </Link>
        </Panel>
    );
}

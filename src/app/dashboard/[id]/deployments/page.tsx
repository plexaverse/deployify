'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { GitCommit } from 'lucide-react';
import { DeploymentDialogs, DeploymentTable, useDeploymentActions } from '@/components/DeploymentTable';
import { EmptyState } from '@/components/EmptyState';
import { Chip, Eyebrow, PageBody, PageHead, Panel } from '@/components/kit';
import { ProjectPending, useProject } from '@/components/ProjectState';
import { Button, buttonVariants } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { ago, commitTitle, deploymentStatus, hostOf, isRunning, shortSha } from '@/lib/deployment-view';
import { useStore } from '@/store';

type Filter = 'all' | 'production' | 'preview';

export default function DeploymentsPage() {
    const project = useProject();
    const { currentDeployments: deployments, fetchDeployments, setSelectedLogsId, isRedeploying } = useStore();
    const { redeploy, cancel } = useDeploymentActions(project?.id);
    const [filter, setFilter] = useState<Filter>('all');

    const projectId = project?.id;
    const active = deployments.some(isRunning);

    // Follow a running build until it ends.
    useEffect(() => {
        if (!projectId || !active) return;
        const interval = setInterval(() => fetchDeployments(projectId), 5000);
        return () => clearInterval(interval);
    }, [projectId, active, fetchDeployments]);

    if (!project) return <ProjectPending />;

    const running = deployments.find(isRunning);
    const lastLive = deployments.find((d) => d.type === 'production' && d.status === 'ready');
    const shown = deployments.filter((d) => filter === 'all' || d.type === filter);

    return (
        <PageBody>
            <PageHead
                label={project.name}
                title="Deployments."
                lead="Every push, newest first. Open one to read its build log."
                actions={
                    <>
                        {deployments.length >= 2 && (
                            <Link href={`/dashboard/${project.id}/deployments/compare`} className={buttonVariants({ variant: 'secondary' })}>Compare two</Link>
                        )}
                        <Button onClick={() => redeploy(false)} loading={isRedeploying}>{deployments.length ? 'Redeploy' : 'Deploy'}</Button>
                    </>
                }
            />

            {deployments.length === 0 ? (
                <EmptyState
                    title="No deploys yet"
                    icon={GitCommit}
                    description={<>Push to <code className="font-mono text-[var(--foreground)]">{project.defaultBranch}</code> and it shows up here.</>}
                />
            ) : (
                <>
                    {(running || lastLive) && (
                        <div className="grid items-stretch gap-5 lg:grid-cols-2">
                            {running && (
                                <Panel tone="night" className="flex flex-col gap-6 pb-14">
                                    <div className="flex items-center justify-between gap-3">
                                        <Eyebrow>Building now</Eyebrow>
                                        <Chip tone="warn" pulse>{deploymentStatus(running.status).label}</Chip>
                                    </div>
                                    <div className="min-w-0">
                                        <h2 className="line-clamp-2 text-2xl font-extrabold">{commitTitle(running)}</h2>
                                        <p className="mt-2 truncate font-mono text-sm text-[var(--muted-foreground)]">{running.gitBranch} · {shortSha(running)} · started {ago(running.createdAt)}</p>
                                    </div>
                                    <div className="mt-auto flex flex-wrap gap-3">
                                        <Button onClick={() => setSelectedLogsId(running.id)}>Watch the build</Button>
                                        <Button variant="secondary" onClick={() => cancel(running.id)}>Cancel</Button>
                                    </div>
                                </Panel>
                            )}
                            {lastLive && (
                                <Panel tone="lavender" className="flex flex-col gap-6">
                                    <Eyebrow>Last one to go live</Eyebrow>
                                    <div className="min-w-0">
                                        <h2 className="line-clamp-2 text-2xl font-extrabold">{commitTitle(lastLive)}</h2>
                                        <p className="mt-2 truncate font-mono text-sm text-[var(--muted-foreground)]">{lastLive.gitBranch} · {shortSha(lastLive)} · {ago(lastLive.createdAt)}</p>
                                    </div>
                                    {(project.productionUrl || lastLive.url) && (
                                        <div className="mt-auto">
                                            <a href={project.productionUrl || lastLive.url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ className: 'max-w-full' })}>
                                                <span className="truncate">Open {project.customDomain || hostOf(project.productionUrl || lastLive.url)}</span>
                                            </a>
                                        </div>
                                    )}
                                </Panel>
                            )}
                        </div>
                    )}

                    <Panel>
                        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                            <h2 className="font-mono text-xl font-semibold tracking-tight sm:text-[1.375rem]">History</h2>
                            <SegmentedControl
                                options={[{ value: 'all', label: 'All' }, { value: 'production', label: 'Production' }, { value: 'preview', label: 'Previews' }]}
                                value={filter}
                                onChange={(value) => setFilter(value as Filter)}
                            />
                        </div>
                        {shown.length > 0
                            ? <DeploymentTable deployments={shown} projectId={project.id} />
                            : <p className="py-6 text-[var(--muted-foreground)]">{filter === 'preview' ? 'No previews yet. Open a pull request to get one.' : 'No production deploys yet.'}</p>}
                    </Panel>
                </>
            )}

            <DeploymentDialogs projectId={project.id} />
        </PageBody>
    );
}

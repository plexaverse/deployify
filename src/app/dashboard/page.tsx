'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Plus, Search, X } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { OnboardingGuide } from '@/components/OnboardingGuide';
import { ProjectCard } from '@/components/ProjectCard';
import { BarRow, Chip, Eyebrow, MeterTicks, PageBody, PageHead, Panel, PanelTitle, StatStrip } from '@/components/kit';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useTeam } from '@/contexts/TeamContext';
import { ago, commitTitle, deploymentStatus, hostOf, isRunning, shortSha } from '@/lib/deployment-view';
import type { Project } from '@/types';

interface InfraSummary {
    totalConnectors: number;
    healthyConnectors: number;
    degradedConnectors: number;
    unhealthyConnectors: number;
}

interface Usage {
    usage: { deployments: number; buildMinutes: number };
    limits: { deployments: number | null; buildMinutes: number | null };
    tier: { name: string };
}

const time = (project: Project) => new Date(project.latestDeployment?.createdAt || project.updatedAt).getTime();

/** The project to put first: one that is building, otherwise the one deployed last. */
function pickFeatured(projects: Project[]): Project | undefined {
    const deployed = projects.filter((p) => p.latestDeployment).sort((a, b) => time(b) - time(a));
    return deployed.find((p) => isRunning(p.latestDeployment!)) || deployed[0];
}

export default function DashboardPage() {
    const { activeTeam, isLoading: isTeamLoading } = useTeam();
    const teamId = activeTeam?.id;
    const [projects, setProjects] = useState<Project[]>([]);
    const [infra, setInfra] = useState<InfraSummary | null>(null);
    const [usage, setUsage] = useState<Usage | null>(null);
    const [loading, setLoading] = useState(true);
    const [projectsError, setProjectsError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const searchRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (e.key !== '/' || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return;
            e.preventDefault();
            searchRef.current?.focus();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const load = useCallback(async () => {
        const scope = teamId ? `?teamId=${teamId}` : '';
        setLoading(true);
        const projectsRequest = fetch(`/api/projects${scope}`)
            .then(async (response) => {
                // A failed load must never look like an empty account: that would show the
                // first-run screen to someone who has live projects.
                if (!response.ok) throw new Error(`Failed to load projects (${response.status})`);
                const data = await response.json();
                setProjects(data.projects || []);
                setProjectsError(null);
            })
            .catch((error) => {
                console.error('Failed to fetch projects:', error);
                setProjectsError('Your projects did not load. They are safe, this is only the list.');
            });

        // The side panels are extras. Without their data they are simply not shown.
        fetch(`/api/infrastructure/health${scope}`)
            .then((response) => response.json())
            .then((data) => setInfra(data.success ? data.summary : null))
            .catch(() => setInfra(null));
        fetch('/api/billing/usage')
            .then((response) => (response.ok ? response.json() : null))
            .then(setUsage)
            .catch(() => setUsage(null));

        await projectsRequest;
        setLoading(false);
    }, [teamId]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the list for the open team
        if (!isTeamLoading) load();
    }, [isTeamLoading, load]);

    const needle = query.trim().toLowerCase();
    const shown = projects.filter((p) => p.name.toLowerCase().includes(needle) || p.repoFullName.toLowerCase().includes(needle));
    const featured = pickFeatured(projects);
    const deployed = projects.filter((p) => p.latestDeployment);
    const live = deployed.filter((p) => p.latestDeployment!.status === 'ready').length;
    const failed = deployed.filter((p) => p.latestDeployment!.status === 'error').length;
    const building = deployed.filter((p) => isRunning(p.latestDeployment!)).length;

    return (
        <PageBody>
            <PageHead
                label={activeTeam?.name || 'Personal'}
                title="Projects."
                lead={projects.length > 0 ? 'Everything you have connected, and how its last deploy went.' : undefined}
                actions={projects.length > 0 && (
                    <Link href="/new" className={buttonVariants({ className: 'gap-2' })}>
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        New project
                    </Link>
                )}
            />

            {loading && (
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]" aria-label="Loading projects">
                    <div className="grid content-start gap-5">
                        <Skeleton className="h-64 rounded-3xl" />
                        <div className="grid gap-5 sm:grid-cols-2">
                            {[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-52 rounded-3xl" />)}
                        </div>
                    </div>
                    <Skeleton className="hidden h-80 rounded-3xl lg:block" />
                </div>
            )}

            {!loading && projectsError && (
                <EmptyState title="Could not load projects" description={projectsError} action={<Button onClick={load}>Try again</Button>} />
            )}

            {!loading && !projectsError && projects.length === 0 && <OnboardingGuide />}

            {!loading && !projectsError && projects.length > 0 && (
                <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <div className="grid min-w-0 gap-5">
                        {featured && <FeaturedProject project={featured} />}

                        <div className="relative">
                            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" aria-hidden="true" />
                            <Input
                                ref={searchRef}
                                type="text"
                                placeholder="Find a project"
                                aria-label="Find a project"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }}
                                className="pl-11 pr-12"
                            />
                            {query && (
                                <button
                                    type="button"
                                    onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                                    className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                    aria-label="Clear search"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            )}
                        </div>

                        {shown.length === 0 ? (
                            <EmptyState
                                title="No project by that name"
                                description={`Nothing matches "${query}".`}
                                action={<Button variant="secondary" onClick={() => setQuery('')}>Clear search</Button>}
                            />
                        ) : (
                            <div className="grid gap-5 sm:grid-cols-2">
                                {shown.map((project) => <ProjectCard key={project.id} project={project} />)}
                                {!needle && (
                                    <Link
                                        href="/new"
                                        className="flex min-h-[200px] flex-col items-center justify-center gap-3 rounded-3xl border border-dashed border-[var(--border-hover)] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--card)] hover:text-[var(--foreground)]"
                                    >
                                        <Plus className="h-6 w-6" aria-hidden="true" />
                                        <span className="font-semibold">Import from GitHub</span>
                                    </Link>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="grid min-w-0 gap-5 sm:grid-cols-2 lg:grid-cols-1">
                        {deployed.length > 0 && (
                            <Panel>
                                <PanelTitle>Last deploys</PanelTitle>
                                <p className="mt-6 flex items-baseline gap-2">
                                    <span className="font-display text-5xl font-extrabold tracking-[-0.045em]">{live}</span>
                                    <span className="text-[var(--muted-foreground)]">of {deployed.length} live</span>
                                </p>
                                <div className="mt-4"><MeterTicks percent={(live / deployed.length) * 100} /></div>
                                {(failed > 0 || building > 0) && (
                                    <p className="mt-4 text-[0.9375rem] text-[var(--muted-foreground)]">
                                        {[building > 0 && `${building} building`, failed > 0 && `${failed} failed`].filter(Boolean).join(', ')}
                                    </p>
                                )}
                            </Panel>
                        )}

                        {infra && infra.totalConnectors > 0 && (
                            <Panel tone="blue">
                                <PanelTitle>Databases</PanelTitle>
                                <div className="mt-6">
                                    <StatStrip
                                        items={[
                                            { value: infra.healthyConnectors, label: 'healthy' },
                                            { value: infra.degradedConnectors, label: 'slow' },
                                            { value: infra.unhealthyConnectors, label: 'down' },
                                        ]}
                                    />
                                </div>
                                <Link href="/dashboard/infrastructure" className={buttonVariants({ variant: 'secondary', className: 'mt-6 w-full' })}>
                                    Open infrastructure
                                </Link>
                            </Panel>
                        )}

                        {usage && (
                            <Panel tone="lavender">
                                <PanelTitle sub="This month, on your own plan">Used on {usage.tier.name}</PanelTitle>
                                <div className="mt-6 grid gap-5">
                                    {([['Deploys', usage.usage.deployments, usage.limits.deployments], ['Build minutes', usage.usage.buildMinutes, usage.limits.buildMinutes]] as const).map(([name, used, limit]) => (
                                        <BarRow
                                            key={name}
                                            name={name}
                                            value={limit ? `${Math.round(used)} of ${limit.toLocaleString('en-IN')}` : `${Math.round(used)}, no limit`}
                                            percent={limit ? (used / limit) * 100 : 0}
                                        />
                                    ))}
                                </div>
                                <Link href="/billing" className={buttonVariants({ className: 'mt-6 w-full' })}>See billing</Link>
                            </Panel>
                        )}
                    </div>
                </div>
            )}
        </PageBody>
    );
}

function FeaturedProject({ project }: { project: Project }) {
    const latest = project.latestDeployment!;
    const running = isRunning(latest);
    const { label, tone, pulse } = deploymentStatus(latest.status);
    const address = project.customDomain || hostOf(project.productionUrl);

    return (
        <Panel tone="night" className="grid gap-8 pb-20 sm:pb-24">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Eyebrow>{running ? 'Building now' : 'Deployed last'}</Eyebrow>
                <Chip tone={tone} pulse={pulse}>{label}</Chip>
            </div>
            <div className="grid gap-3">
                <h2 className="truncate text-3xl font-extrabold sm:text-[2.5rem] sm:leading-tight">{project.name}</h2>
                <p className="text-lg text-[var(--muted-foreground)]">
                    {commitTitle(latest)}
                    <span className="ml-3 whitespace-nowrap font-mono text-sm">{shortSha(latest)} · {ago(latest.createdAt)}</span>
                </p>
            </div>
            <div className="flex flex-wrap gap-3">
                <Link href={running ? `/dashboard/${project.id}/deployments` : `/dashboard/${project.id}`} className={buttonVariants({})}>
                    {running ? 'Watch the build' : 'Open project'}
                </Link>
                {address && (
                    <a href={project.productionUrl || `https://${address}`} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: 'secondary' })}>
                        Open the site
                    </a>
                )}
            </div>
        </Panel>
    );
}

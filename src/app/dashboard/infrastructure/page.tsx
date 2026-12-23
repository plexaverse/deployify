'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Database, Search } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { Dot, Eyebrow, MeterTicks, PageBody, PageHead, Panel, PanelTitle, StatStrip, Status, type Tone } from '@/components/kit';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { useTeam } from '@/contexts/TeamContext';
import { cityOf } from '@/lib/regions';
import { STORAGE_STATES, storageHealthOf, storageStateOf, type StorageState } from '@/lib/storage-state';
import { storageTypeName } from '@/lib/storage-types';
import type { Project, StorageConfig } from '@/types';

interface FleetDatabase extends StorageConfig {
    projectId: string;
    projectName: string;
    projectRegion: string | null;
}

interface Summary {
    totalEstimatedMonthlyCost?: number;
    totalPotentialSavings?: number;
    averageSecurityScore?: number;
    totalRisks?: number;
    costForecast?: { month: string; cost: number }[];
}

interface Fleet {
    databases: FleetDatabase[];
    summary: Summary | null;
    projectHealth: Record<string, { estimatedMonthlyCost: number }>;
}

const FIRST_ISSUES = 6;
const dollars = (value: number | undefined) => `$${Math.round(value || 0).toLocaleString('en-US')}`;

interface Issue { id: string; tone: Tone; title: string; text: string; href: string }

function issuesOf(db: FleetDatabase): Issue[] {
    const found: Omit<Issue, 'id' | 'href'>[] = [];
    const meta = db.metadata || {};
    const health = storageHealthOf(db);
    const state = storageStateOf(db);

    if (state === 'unhealthy') {
        found.push({ tone: 'error', title: `${db.name} is not answering`, text: db.lastError || `${db.projectName} cannot reach it right now.` });
    }
    if (state === 'degraded') {
        found.push({
            tone: 'warn',
            title: `${db.name} is slow`,
            text: health?.latency ? `It answered in ${health.latency} ms.${health.baselineLatency ? ` The usual time is ${health.baselineLatency} ms.` : ''}` : 'It takes longer to answer than usual.',
        });
    }
    const risks = (meta.security as { risks?: { level?: string; title?: string; description?: string }[] } | undefined)?.risks || [];
    for (const risk of risks) {
        found.push({ tone: risk.level === 'critical' || risk.level === 'high' ? 'error' : 'warn', title: `${db.name}: ${risk.title || 'security risk'}`, text: risk.description || 'Open the project to see how to fix it.' });
    }
    if (meta.iamOverprivileged) {
        found.push({ tone: 'warn', title: `${db.name} has more access than it needs`, text: `Extra roles: ${((meta.excessiveRoles as string[]) || []).join(', ') || 'see the project'}.` });
    }
    const appRegion = db.projectRegion;
    const dbRegion = db.region || (meta.region as string | undefined);
    if (appRegion && dbRegion && appRegion !== dbRegion) {
        found.push({ tone: 'warn', title: `${db.name} is far from its app`, text: `The app runs in ${cityOf(appRegion)} and the database in ${cityOf(dbRegion)}, so every query travels.` });
    }
    const advice = (meta.optimization as { recommendations?: { reason?: string }[] } | undefined)?.recommendations || [];
    for (const item of advice) {
        if (item.reason) found.push({ tone: 'info', title: `${db.name} could be a better size`, text: item.reason });
    }
    if (db.dormancy?.isDormant) {
        found.push({ tone: 'info', title: `${db.name} is hardly used`, text: `It has been idle for the last ${db.dormancy.analysisPeriodDays} days. You could move it to a smaller size.` });
    }
    if (meta.readyForCutover && !meta.cutoverComplete) {
        found.push({ tone: 'info', title: `${db.name} is ready to move`, text: 'The copy is complete. You can switch the app over to it.' });
    }
    if (db.type.includes('cloud-sql') && meta.maintenanceRecommendation && !meta.maintenanceWindowSynced) {
        found.push({ tone: 'info', title: `${db.name} has a better time for updates`, text: 'We found the hours in which it is used the least.' });
    }
    return found.map((issue, index) => ({ ...issue, id: `${db.projectId}:${db.id}:${index}`, href: `/dashboard/${db.projectId}/storage` }));
}

export default function InfrastructurePage() {
    const { activeTeam, isLoading: isTeamLoading } = useTeam();
    const [fleet, setFleet] = useState<Fleet | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [search, setSearch] = useState('');
    const [stateFilter, setStateFilter] = useState<'all' | StorageState>('all');
    const [typeFilter, setTypeFilter] = useState('all');
    const [showAllIssues, setShowAllIssues] = useState(false);

    useEffect(() => {
        if (isTeamLoading) return;
        let current = true;
        const query = activeTeam ? `?teamId=${activeTeam.id}` : '';

        async function load() {
            setFleet(null);
            setFailed(false);
            try {
                const [projectsRes, healthRes] = await Promise.all([fetch(`/api/projects${query}`), fetch(`/api/infrastructure/health${query}`)]);
                if (!projectsRes.ok) throw new Error('Projects did not load');
                const projects: Project[] = (await projectsRes.json()).projects || [];
                const health = healthRes.ok ? await healthRes.json() : null;
                if (!current) return;
                setFleet({
                    databases: projects
                        .flatMap((project) => (project.storageConfigs || []).map((config) => ({ ...config, projectId: project.id, projectName: project.name, projectRegion: project.region || null })))
                        .sort((a, b) => STORAGE_STATES[storageStateOf(a)].order - STORAGE_STATES[storageStateOf(b)].order),
                    summary: health?.success ? health.summary : null,
                    projectHealth: health?.projectHealth || {},
                });
            } catch (error) {
                console.error('Failed to load the databases:', error);
                if (current) setFailed(true);
            }
        }

        load();
        return () => { current = false; };
    }, [activeTeam, isTeamLoading, attempt]);

    const databases = useMemo(() => fleet?.databases || [], [fleet]);
    const types = useMemo(() => Array.from(new Set(databases.map((db) => db.type))), [databases]);
    const issues = useMemo(() => {
        const order: Partial<Record<Tone, number>> = { error: 0, warn: 1, info: 2 };
        return databases.flatMap(issuesOf).sort((a, b) => (order[a.tone] ?? 3) - (order[b.tone] ?? 3));
    }, [databases]);
    const projectCosts = useMemo(() => {
        const names = new Map(databases.map((db) => [db.projectId, db.projectName]));
        return Object.entries(fleet?.projectHealth || {})
            .filter(([id, health]) => names.has(id) && health.estimatedMonthlyCost > 0)
            .map(([id, health]) => ({ id, name: names.get(id)!, cost: health.estimatedMonthlyCost }))
            .sort((a, b) => b.cost - a.cost);
    }, [databases, fleet]);

    const text = search.trim().toLowerCase();
    const shown = databases.filter((db) =>
        (!text || [db.name, db.projectName, storageTypeName(db.type)].some((value) => value.toLowerCase().includes(text))) &&
        (stateFilter === 'all' || storageStateOf(db) === stateFilter) &&
        (typeFilter === 'all' || db.type === typeFilter)
    );

    const count = (state: StorageState) => databases.filter((db) => storageStateOf(db) === state).length;
    const summary = fleet?.summary;
    const forecast = summary?.costForecast || [];
    const later = forecast[forecast.length - 1]?.cost;
    const checked = databases.some((db) => db.metadata?.security);

    const downloadReport = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify({ summary, connectors: databases }, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `infrastructure-report-${new Date().toISOString().split('T')[0]}.json`;
        link.click();
        URL.revokeObjectURL(url);
    };

    return (
        <PageBody>
            <PageHead label={activeTeam?.name || 'Personal'} title="Infrastructure." lead="Every database your projects use, in one list." />

            {failed ? (
                <EmptyState title="The list did not load" description="Your databases are not affected." action={<Button onClick={() => setAttempt(attempt + 1)}>Try again</Button>} />
            ) : !fleet ? (
                <div role="status" aria-label="Loading databases" className="grid gap-5">
                    <Skeleton className="h-28 rounded-3xl" />
                    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                        <Skeleton className="h-96 rounded-3xl" />
                        <Skeleton className="h-72 rounded-3xl" />
                    </div>
                </div>
            ) : databases.length === 0 ? (
                <EmptyState
                    icon={Database}
                    title="No databases yet"
                    description="Open a project, go to Databases, and create one or connect one you already have."
                    action={<Link href="/dashboard" className={buttonVariants({})}>Open your projects</Link>}
                />
            ) : (
                <>
                    <StatStrip
                        items={[
                            { value: databases.length, label: databases.length === 1 ? 'database' : 'databases' },
                            { value: count('healthy'), label: 'healthy' },
                            { value: count('degraded'), label: 'slow', tone: count('degraded') ? 'warn' : undefined },
                            { value: count('unhealthy'), label: 'not answering', tone: count('unhealthy') ? 'error' : undefined },
                        ]}
                    />

                    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                        <div className="grid min-w-0 gap-5">
                            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_170px_200px]">
                                <div className="relative">
                                    <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" aria-hidden="true" />
                                    <Input type="search" aria-label="Find a database" placeholder="Find a database" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-11" />
                                </div>
                                <NativeSelect aria-label="Status" value={stateFilter} onChange={(e) => setStateFilter(e.target.value as 'all' | StorageState)}>
                                    <option value="all">Any status</option>
                                    {(Object.keys(STORAGE_STATES) as StorageState[]).map((state) => <option key={state} value={state}>{STORAGE_STATES[state].text}</option>)}
                                </NativeSelect>
                                <NativeSelect aria-label="Type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                                    <option value="all">Any type</option>
                                    {types.map((type) => <option key={type} value={type}>{storageTypeName(type)}</option>)}
                                </NativeSelect>
                            </div>

                            <Panel>
                                <PanelTitle className="mb-4">Databases</PanelTitle>
                                {shown.length === 0 ? (
                                    <p className="text-[var(--muted-foreground)]">Nothing matches. <button type="button" className="font-semibold text-[var(--foreground)] underline" onClick={() => { setSearch(''); setStateFilter('all'); setTypeFilter('all'); }}>Show all</button></p>
                                ) : (
                                    <div className="overflow-x-auto">
                                        <table className="data-table">
                                            <thead><tr><th>Name</th><th>Type</th><th>Region</th><th>Status</th><th>Answers in</th></tr></thead>
                                            <tbody>
                                                {shown.map((db) => {
                                                    const state = STORAGE_STATES[storageStateOf(db)];
                                                    const latency = storageHealthOf(db)?.latency;
                                                    return (
                                                        <tr key={`${db.projectId}:${db.id}`}>
                                                            <td>
                                                                <Link href={`/dashboard/${db.projectId}/storage`} className="font-semibold !text-[var(--foreground)] hover:underline">{db.name}</Link>
                                                                <span className="block font-mono text-sm">{db.projectName}</span>
                                                            </td>
                                                            <td>{storageTypeName(db.type)}</td>
                                                            <td className="whitespace-nowrap">{cityOf(db.region || (db.metadata?.region as string)) || '-'}</td>
                                                            <td><Status tone={state.tone} pulse={storageStateOf(db) === 'provisioning'}>{state.text}</Status></td>
                                                            <td className="whitespace-nowrap tabular-nums">{latency ? `${latency} ms` : '-'}</td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </Panel>

                            <Panel>
                                <PanelTitle>Worth fixing</PanelTitle>
                                {issues.length === 0 ? (
                                    <p className="mt-5 text-[var(--muted-foreground)]">Nothing right now.</p>
                                ) : (
                                    <>
                                        <ul className="mt-5 divide-y divide-[var(--border)]">
                                            {(showAllIssues ? issues : issues.slice(0, FIRST_ISSUES)).map((issue) => (
                                                <li key={issue.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 first:pt-0 last:pb-0">
                                                    <Dot tone={issue.tone} />
                                                    <div className="min-w-0 flex-1 basis-56">
                                                        <p className="font-semibold">{issue.title}</p>
                                                        <p className="text-[0.9375rem] text-[var(--muted-foreground)]">{issue.text}</p>
                                                    </div>
                                                    <Link href={issue.href} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>Open</Link>
                                                </li>
                                            ))}
                                        </ul>
                                        {issues.length > FIRST_ISSUES && (
                                            <Button variant="ghost" size="sm" className="mt-4" onClick={() => setShowAllIssues(!showAllIssues)}>
                                                {showAllIssues ? 'Show fewer' : `Show all ${issues.length}`}
                                            </Button>
                                        )}
                                    </>
                                )}
                            </Panel>
                        </div>

                        <div className="grid min-w-0 gap-5 sm:grid-cols-2 lg:grid-cols-1">
                            {summary && (
                                <Panel tone="blue">
                                    <Eyebrow>Estimated cost a month</Eyebrow>
                                    <p className="mt-2 font-display text-5xl font-extrabold tracking-[-0.045em]">{dollars(summary.totalEstimatedMonthlyCost)}</p>
                                    <p className="mt-3 text-[var(--muted-foreground)]">
                                        Worked out from the size of each database, not from your bill.
                                        {later !== undefined && Math.round(later) !== Math.round(summary.totalEstimatedMonthlyCost || 0) && ` About ${dollars(later)} in ${forecast.length} months.`}
                                    </p>
                                    {projectCosts.length > 0 && (
                                        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-3">
                                            {projectCosts.slice(0, 6).map((project) => <p key={project.id} className="flex justify-between gap-4 text-[0.9375rem]"><span className="min-w-0 truncate text-[var(--muted-foreground)]">{project.name}</span><span className="font-semibold tabular-nums">{dollars(project.cost)}</span></p>)}
                                        </div>
                                    )}
                                    {!!summary.totalPotentialSavings && <p className="mt-5 border-t border-[var(--border)] pt-4">Smaller sizes could save about {dollars(summary.totalPotentialSavings)} a month.</p>}
                                </Panel>
                            )}
                            {summary && (
                                <Panel>
                                    <Eyebrow>Security score</Eyebrow>
                                    {checked ? (
                                        <>
                                            <p className="mb-4 mt-2 font-display text-5xl font-extrabold tracking-[-0.045em]">{summary.averageSecurityScore}</p>
                                            <MeterTicks percent={summary.averageSecurityScore || 0} />
                                            <p className="mt-4 text-[var(--muted-foreground)]">{summary.totalRisks ? `${summary.totalRisks} ${summary.totalRisks === 1 ? 'risk' : 'risks'} found. They are in the list on this page.` : 'No risks found.'}</p>
                                        </>
                                    ) : (
                                        <p className="mt-2 text-[var(--muted-foreground)]">No database has been checked yet. Open one and run its security check.</p>
                                    )}
                                    <Button variant="secondary" className="mt-5" onClick={downloadReport}>Download the report</Button>
                                </Panel>
                            )}
                        </div>
                    </div>
                </>
            )}
        </PageBody>
    );
}

'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ArrowLeftRight } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { Eyebrow, KeyRow, PageBody, PageHead, Panel, PanelTitle } from '@/components/kit';
import { ProjectPending, useProject } from '@/components/ProjectState';
import { StatusBadge } from '@/components/StatusBadge';
import { buttonVariants } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { commitTitle, dateTime, shortSha } from '@/lib/deployment-view';
import { cn, formatDuration } from '@/lib/utils';
import { useStore } from '@/store';
import type { Deployment } from '@/types';

interface Row {
    name: string;
    before: number | null | undefined;
    after: number | null | undefined;
    show: (value: number) => string;
    lowerIsBetter?: boolean;
}

const ms = (value: number) => `${(value / 1000).toFixed(1)} s`;

export default function CompareDeploymentsPage() {
    const project = useProject();
    const router = useRouter();
    const searchParams = useSearchParams();
    const { currentDeployments: deployments, isLoadingProject } = useStore();
    const [picked, setPicked] = useState<{ base?: string; target?: string }>({});

    if (!project) return <ProjectPending />;

    const baseId = picked.base || searchParams.get('base') || deployments[1]?.id || '';
    const targetId = picked.target || searchParams.get('target') || deployments[0]?.id || '';
    const before = deployments.find((d) => d.id === baseId);
    const after = deployments.find((d) => d.id === targetId);

    const pick = (base: string, target: string) => {
        setPicked({ base, target });
        router.replace(`/dashboard/${project.id}/deployments/compare?base=${base}&target=${target}`, { scroll: false });
    };

    const rows: Row[] = before && after ? [
        { name: 'Build time', before: before.buildDurationMs, after: after.buildDurationMs, show: (v: number) => formatDuration(v), lowerIsBetter: true },
        { name: 'Performance score', before: before.performanceMetrics?.performanceScore, after: after.performanceMetrics?.performanceScore, show: (v: number) => String(Math.round(v * 100)) },
        { name: 'Main content shows (LCP)', before: before.performanceMetrics?.lcp, after: after.performanceMetrics?.lcp, show: ms, lowerIsBetter: true },
        { name: 'Layout moves (CLS)', before: before.performanceMetrics?.cls, after: after.performanceMetrics?.cls, show: (v: number) => v.toFixed(3), lowerIsBetter: true },
    ] : [];
    const measured = rows.filter((row) => row.before != null || row.after != null);
    const results = measured.map((row) => ({ row, ...judge(row) }));
    const better = results.filter((r) => r.verdict === 'better').map((r) => r.row.name.toLowerCase());
    const worse = results.filter((r) => r.verdict === 'worse').map((r) => r.row.name.toLowerCase());

    return (
        <PageBody>
            <PageHead
                label={project.name}
                title="Compare."
                lead="Two deploys side by side: how long they took to build and how fast the site is."
                actions={
                    <Link href={`/dashboard/${project.id}/deployments`} className={buttonVariants({ variant: 'secondary', className: 'gap-2' })}>
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        Deployments
                    </Link>
                }
            />

            {deployments.length < 2 && !isLoadingProject ? (
                <EmptyState title="Two deploys are needed" icon={ArrowLeftRight} description="Deploy once more and come back." />
            ) : (
                <>
                    <div className="grid gap-5 md:grid-cols-2">
                        <Side title="Before" deployments={deployments} value={baseId} deployment={before} onChange={(id) => pick(id, targetId)} />
                        <Side title="After" deployments={deployments} value={targetId} deployment={after} onChange={(id) => pick(baseId, id)} highlight />
                    </div>

                    {before && after && (
                        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                            <Panel>
                                <PanelTitle>What changed</PanelTitle>
                                {measured.length === 0 ? (
                                    <p className="mt-6 text-[var(--muted-foreground)]">Neither deploy has a build time or a speed measurement yet.</p>
                                ) : (
                                    <div className="mt-5 overflow-x-auto">
                                        <table className="data-table">
                                            <thead><tr><th>Measured</th><th>Before</th><th>After</th><th>Change</th></tr></thead>
                                            <tbody>
                                                {results.map(({ row, verdict, change }) => (
                                                    <tr key={row.name}>
                                                        <td className="min-w-40">{row.name}</td>
                                                        <td className="whitespace-nowrap font-mono tabular-nums">{row.before != null ? row.show(row.before) : 'None'}</td>
                                                        <td className="whitespace-nowrap font-mono font-semibold tabular-nums !text-[var(--foreground)]">{row.after != null ? row.show(row.after) : 'None'}</td>
                                                        <td className={cn('whitespace-nowrap', verdict === 'better' && '!text-[var(--success)]', verdict === 'worse' && '!text-[var(--error)]')}>{change}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </Panel>

                            <Panel tone="lavender">
                                <PanelTitle>In short</PanelTitle>
                                <p className="mt-5 text-lg leading-relaxed">
                                    {before.id === after.id
                                        ? 'This is the same deploy on both sides. Pick another one.'
                                        : better.length === 0 && worse.length === 0
                                            ? 'Nothing measured has changed between these two.'
                                            : [better.length > 0 && `Better: ${better.join(', ')}.`, worse.length > 0 && `Worse: ${worse.join(', ')}.`].filter(Boolean).join(' ')}
                                </p>
                            </Panel>
                        </div>
                    )}
                </>
            )}
        </PageBody>
    );
}

function judge(row: Row): { verdict: 'better' | 'worse' | 'same' | 'unknown'; change: string } {
    if (row.before == null || row.after == null) return { verdict: 'unknown', change: 'Cannot compare' };
    const diff = row.after - row.before;
    if (diff === 0 || row.show(row.before) === row.show(row.after)) return { verdict: 'same', change: 'Same' };
    const percent = row.before !== 0 ? `${diff > 0 ? '+' : ''}${Math.round((diff / row.before) * 100)}%` : diff > 0 ? 'Higher' : 'Lower';
    return { verdict: (row.lowerIsBetter ? diff < 0 : diff > 0) ? 'better' : 'worse', change: percent };
}

function Side({ title, deployments, value, deployment, onChange, highlight }: {
    title: string;
    deployments: Deployment[];
    value: string;
    deployment?: Deployment;
    onChange: (id: string) => void;
    highlight?: boolean;
}) {
    const selectId = useId();
    return (
        <Panel tone={highlight ? 'corner' : 'ink'} className="grid content-start gap-6">
            <label htmlFor={selectId}><Eyebrow>{title}</Eyebrow></label>
            <NativeSelect id={selectId} value={value} onChange={(e) => onChange(e.target.value)}>
                {deployments.map((d) => (
                    <option key={d.id} value={d.id}>{shortSha(d)} · {commitTitle(d)}</option>
                ))}
            </NativeSelect>
            {deployment && (
                <div className="grid gap-3">
                    <h2 className="line-clamp-2 text-2xl font-extrabold">{commitTitle(deployment)}</h2>
                    <StatusBadge status={deployment.status} />
                    <div className="mt-2 grid gap-2.5">
                        <KeyRow name="Branch">{deployment.gitBranch}</KeyRow>
                        <KeyRow name="Kind">{deployment.type === 'production' ? 'Production' : 'Preview'}</KeyRow>
                        <KeyRow name="Author">{deployment.gitCommitAuthor}</KeyRow>
                        <KeyRow name="Started">{dateTime(deployment.createdAt)}</KeyRow>
                    </div>
                </div>
            )}
        </Panel>
    );
}

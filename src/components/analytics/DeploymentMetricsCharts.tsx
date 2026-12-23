'use client';

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AXIS, ChartTooltip, shortDate } from '@/components/analytics/ChartTooltip';
import { Panel, PanelTitle } from '@/components/kit';
import { commitTitle } from '@/lib/deployment-view';
import { formatDuration } from '@/lib/utils';
import type { Deployment } from '@/types';

/** Build time and speed score of the last deploys, oldest on the left. */
/** Up to five even steps that read well as minutes and seconds. */
function durationTicks(longest: number): number[] {
    const step = [5, 15, 30, 60, 120, 300, 600, 900].find((s) => longest <= s * 4) ?? Math.ceil(longest / 4 / 600) * 600;
    return Array.from({ length: Math.max(1, Math.ceil(longest / step)) + 1 }, (_, i) => i * step);
}

export function DeploymentMetricsCharts({ deployments }: { deployments: Deployment[] }) {
    const rows = deployments
        .filter((d) => d.status === 'ready' && d.buildDurationMs)
        .slice(0, 20)
        .reverse()
        .map((d) => ({
            id: d.id,
            date: new Date(d.createdAt).toISOString(),
            seconds: Math.round(d.buildDurationMs! / 1000),
            score: d.performanceMetrics ? Math.round(d.performanceMetrics.performanceScore * 100) : null,
            commit: commitTitle(d),
        }));
    const scored = rows.filter((row) => row.score !== null);

    if (rows.length < 2) return null;

    const title = (label: string, row: Record<string, unknown>) => (
        <>
            <span className="block truncate font-semibold text-[var(--foreground)]">{String(row.commit)}</span>
            {shortDate(label)}
        </>
    );

    const ticks = durationTicks(Math.max(...rows.map((row) => row.seconds)));

    return (
        <div className={scored.length > 1 ? 'grid gap-5 md:grid-cols-2' : 'grid gap-5'}>
            <Panel>
                <PanelTitle sub={`Last ${rows.length} that went live`}>Build time</PanelTitle>
                <div className="mt-6 h-[220px]">
                    <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={rows} margin={{ top: 8, right: 0, bottom: 0, left: -18 }} barCategoryGap={2}>
                            <CartesianGrid stroke="var(--border)" vertical={false} />
                            <XAxis dataKey="date" {...AXIS} tickFormatter={shortDate} minTickGap={24} dy={8} />
                            <YAxis {...AXIS} width={64} ticks={ticks} domain={[0, ticks[ticks.length - 1]]} tickFormatter={(value) => (value < 60 ? `${value}s` : `${Math.floor(value / 60)}m${value % 60 ? ` ${value % 60}s` : ''}`)} />
                            <Tooltip content={<ChartTooltip title={title} format={(value) => formatDuration(value * 1000)} />} cursor={{ fill: 'var(--secondary)' }} />
                            <Bar dataKey="seconds" name="Build time" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={22} />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
            </Panel>
            {scored.length > 1 && (
                <Panel>
                    <PanelTitle sub="Out of 100, measured after each deploy">Performance score</PanelTitle>
                    <div className="mt-6 h-[220px]">
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart data={scored} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                                <CartesianGrid stroke="var(--border)" vertical={false} />
                                <XAxis dataKey="date" {...AXIS} tickFormatter={shortDate} minTickGap={24} dy={8} />
                                <YAxis {...AXIS} domain={[0, 100]} width={56} />
                                <Tooltip content={<ChartTooltip title={title} />} cursor={{ stroke: 'var(--border-hover)' }} />
                                <Line type="monotone" dataKey="score" name="Score" stroke="var(--chart-2)" strokeWidth={2} dot={{ r: 4, fill: 'var(--chart-2)', strokeWidth: 0 }} activeDot={{ r: 6 }} />
                            </LineChart>
                        </ResponsiveContainer>
                    </div>
                </Panel>
            )}
        </div>
    );
}

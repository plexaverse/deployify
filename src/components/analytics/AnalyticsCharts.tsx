'use client';

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AXIS, ChartTooltip, shortDate } from '@/components/analytics/ChartTooltip';
import { BarRow, Dot, Panel, PanelTitle, StatStrip, type Tone } from '@/components/kit';
import type { AnalyticsStats } from '@/types';

const seconds = (value: number) => `${(value / 1000).toFixed(1)} s`;
const millis = (value: number) => `${Math.round(value)} ms`;

const VITALS: { key: keyof AnalyticsStats['performance']; name: string; good: number; poor: number; show: (v: number) => string }[] = [
    { key: 'lcp', name: 'Main content shows (LCP)', good: 2500, poor: 4000, show: seconds },
    { key: 'fcp', name: 'First thing shows (FCP)', good: 1800, poor: 3000, show: seconds },
    { key: 'ttfb', name: 'Server answers (TTFB)', good: 800, poor: 1800, show: millis },
    { key: 'fid', name: 'First tap answers (FID)', good: 100, poor: 300, show: millis },
    { key: 'cls', name: 'Layout moves (CLS)', good: 0.1, poor: 0.25, show: (v) => v.toFixed(3) },
];

function visitLength(value: number): string {
    const minutes = Math.floor(value / 60);
    const rest = Math.floor(value % 60);
    return minutes > 0 ? `${minutes}m ${rest}s` : `${rest}s`;
}

/** Real measurements only. The page shows an empty state when the API sends placeholder figures. */
export function TrafficNumbers({ data }: { data: AnalyticsStats }) {
    const { visitors, pageviews, bounce_rate, visit_duration } = data.aggregate;
    return (
        <StatStrip
            items={[
                { value: visitors.value.toLocaleString('en-IN'), label: 'visitors' },
                { value: pageviews.value.toLocaleString('en-IN'), label: 'page views' },
                { value: visitLength(visit_duration.value), label: 'per visit' },
                { value: `${Math.round(bounce_rate.value)}%`, label: 'left after one page' },
            ]}
        />
    );
}

export function TrafficChart({ data }: { data: AnalyticsStats }) {
    const rows = data.timeseries;
    return (
        <Panel>
            <PanelTitle
                action={
                    <ul className="flex gap-5 text-sm text-[var(--muted-foreground)]">
                        <li className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[var(--chart-1)]" />Visitors</li>
                        <li className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-[var(--chart-2)]" />Page views</li>
                    </ul>
                }
            >
                Visitors by day
            </PanelTitle>
            {rows.length < 2 ? (
                <p className="mt-6 text-[var(--muted-foreground)]">A line needs at least two days. Choose 7 or 30 days.</p>
            ) : (
                <div className="mt-6 h-[300px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                            <defs>
                                <linearGradient id="visitors-fill" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.35} />
                                    <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid stroke="var(--border)" vertical={false} />
                            <XAxis dataKey="date" {...AXIS} tickFormatter={shortDate} minTickGap={28} dy={8} />
                            <YAxis {...AXIS} allowDecimals={false} width={56} />
                            <Tooltip content={<ChartTooltip title={(label) => shortDate(label)} />} cursor={{ stroke: 'var(--border-hover)' }} />
                            <Area type="monotone" dataKey="visitors" name="Visitors" stroke="var(--chart-1)" strokeWidth={2} fill="url(#visitors-fill)" activeDot={{ r: 5 }} />
                            <Area type="monotone" dataKey="pageviews" name="Page views" stroke="var(--chart-2)" strokeWidth={2} fill="none" activeDot={{ r: 5 }} />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            )}
        </Panel>
    );
}

export function VisitorSpeed({ data }: { data: AnalyticsStats }) {
    // The API answers 0 for a figure it has never received.
    const rows = VITALS.filter((vital) => data.performance?.[vital.key] > 0);
    return (
        <Panel tone="blue">
            <PanelTitle sub="As your visitors measured it">Speed</PanelTitle>
            {rows.length === 0 ? (
                <p className="mt-6 text-[var(--muted-foreground)]">No speed measurements in this period.</p>
            ) : (
                <ul className="mt-6 grid gap-4">
                    {rows.map((vital) => {
                        const value = data.performance[vital.key];
                        const [tone, word]: [Tone, string] = value <= vital.good ? ['live', 'Good'] : value <= vital.poor ? ['warn', 'Could be better'] : ['error', 'Slow'];
                        return (
                            <li key={vital.key} className="flex items-start gap-3">
                                <Dot tone={tone} className="mt-2" />
                                <span className="min-w-0 flex-1">
                                    <span className="block text-[0.9375rem]">{vital.name}</span>
                                    <span className="block text-sm text-[var(--muted-foreground)]">{word}</span>
                                </span>
                                <span className="shrink-0 font-semibold tabular-nums">{vital.show(value)}</span>
                            </li>
                        );
                    })}
                </ul>
            )}
        </Panel>
    );
}

export function TopList({ title, rows, empty }: { title: string; rows: { name: string; visitors: number }[]; empty: string }) {
    const sorted = [...rows].sort((a, b) => b.visitors - a.visitors).slice(0, 6);
    const most = sorted[0]?.visitors || 1;
    return (
        <Panel>
            <PanelTitle>{title}</PanelTitle>
            {sorted.length === 0 ? (
                <p className="mt-6 text-[var(--muted-foreground)]">{empty}</p>
            ) : (
                <div className="mt-6 grid gap-4">
                    {sorted.map((row) => (
                        <BarRow key={row.name} name={row.name} value={row.visitors.toLocaleString('en-IN')} percent={(row.visitors / most) * 100} />
                    ))}
                </div>
            )}
        </Panel>
    );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import {
    Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { ChartTooltip } from '@/components/analytics/ChartTooltip';
import { Brand, Chip, PageHead, Panel } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

type Row = Record<string, unknown>;
interface ChartConfig { type: 'bar' | 'line' | 'area' | 'pie'; xAxis: string; yAxis: string }
interface SharedWidget { name?: string; refreshInterval?: number; chartConfig?: ChartConfig; storageId: string; query: string }

// One hue in steps, so parts of a pie stay apart without a legend of eight colours.
const SLICES = ['#8c80f8', '#0fa573', '#b06be0', '#3f8fd0', '#c07a2c', '#6d6a86'];
const MAX_COLUMNS = 10;
const axis = { stroke: 'var(--muted-foreground)', fontSize: 13, tickLine: false, axisLine: false } as const;

const cell = (value: unknown) => (value === null || value === undefined ? '-' : typeof value === 'object' ? JSON.stringify(value) : typeof value === 'number' ? value.toLocaleString('en-IN') : String(value));

export function SharedView() {
    const { id: widgetId } = useParams();
    const projectId = useSearchParams().get('p');
    const [widget, setWidget] = useState<SharedWidget | null>(null);
    const [rows, setRows] = useState<Row[] | null>(null);
    const [problem, setProblem] = useState<'link' | 'data' | null>(projectId && widgetId ? null : 'link');
    const [updated, setUpdated] = useState<Date | null>(null);

    useEffect(() => {
        if (!projectId || !widgetId) return;
        let current = true;
        fetch(`/api/projects/${projectId}/storage/dashboards/${widgetId}`)
            .then((response) => response.json())
            .then((data) => {
                if (!current) return;
                if (data.success) setWidget(data.widget);
                else setProblem('link');
            })
            .catch(() => { if (current) setProblem('link'); });
        return () => { current = false; };
    }, [projectId, widgetId]);

    const load = useCallback(async () => {
        if (!widget) return;
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${widget.storageId}/query`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ widgetId }),
            });
            const data = await response.json();
            if (!data.success) throw new Error(data.error || 'The query failed');
            setRows(data.results || []);
            setUpdated(new Date());
            setProblem(null);
        } catch (error) {
            console.error('Could not load the shared results:', error);
            setProblem('data');
        }
    }, [projectId, widget, widgetId]);

    useEffect(() => {
        if (!widget) return;
        const first = setTimeout(load, 0);
        const every = widget.refreshInterval && widget.refreshInterval > 0 ? setInterval(load, widget.refreshInterval * 1000) : undefined;
        return () => { clearTimeout(first); clearInterval(every); };
    }, [widget, load]);

    if (problem === 'link') {
        return (
            <Frame>
                <PageHead label="Shared view" title="This link does not work." lead="It may have been switched off or deleted. Ask the person who sent it for a new one." />
            </Frame>
        );
    }

    const when = updated ? `Updated at ${updated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
    const every = widget?.refreshInterval ? `, refreshes every ${widget.refreshInterval} seconds` : '';

    return (
        <Frame>
            <PageHead label="Shared view" title={widget ? widget.name || 'Results' : <Skeleton className="h-14 w-72 max-w-full rounded-2xl" />} lead={when ? when + every + '.' : undefined} />
            {problem === 'data' && !rows ? (
                <Panel className="text-center !py-14">
                    <p className="text-lg text-[var(--muted-foreground)]">The results did not load.</p>
                    <Button className="mt-5" onClick={load}>Try again</Button>
                </Panel>
            ) : !rows ? (
                <Skeleton className="h-96 rounded-3xl" />
            ) : rows.length === 0 ? (
                <Panel className="!py-14 text-center"><p className="text-lg text-[var(--muted-foreground)]">There is nothing to show yet.</p></Panel>
            ) : (
                <>
                    {widget?.chartConfig && <Panel tone="night" className="!pb-10"><SharedChart rows={rows} config={widget.chartConfig} /></Panel>}
                    <Panel><SharedTable rows={rows} /></Panel>
                </>
            )}
            <p className="text-sm text-[var(--muted-foreground)]">Hosted on Deployify. People with this link can see these results and nothing else in the database.</p>
        </Frame>
    );
}

function Frame({ children }: { children: React.ReactNode }) {
    return (
        <div className="on-dark relative min-h-screen bg-black text-[var(--foreground)]">
            <div className="mx-auto w-full max-w-[1100px] px-4 sm:px-8">
                <header className="flex items-center justify-between gap-4 py-7"><Brand /><Chip tone="live">Public link, view only</Chip></header>
                <main id="main-content" className="grid gap-8 pb-20 pt-8">{children}</main>
            </div>
        </div>
    );
}

function SharedChart({ rows, config }: { rows: Row[]; config: ChartConfig }) {
    // Databases often send numbers as text; the chart needs real numbers.
    const data = rows.map((row) => ({ ...row, [config.yAxis]: Number(row[config.yAxis]) || 0 }));
    const margin = { top: 12, right: 8, bottom: 0, left: 0 };
    const frame = (
        <>
            <CartesianGrid stroke="var(--border)" vertical={false} />
            <XAxis dataKey={config.xAxis} {...axis} tickFormatter={(value: unknown) => String(value)} minTickGap={16} />
            <YAxis {...axis} width={56} />
            <Tooltip cursor={{ fill: 'rgba(255,255,255,0.05)', stroke: 'var(--border-hover)' }} content={<ChartTooltip />} />
        </>
    );

    return (
        <div className="h-[380px] w-full" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
                {config.type === 'pie' ? (
                    <PieChart>
                        <Pie data={data} dataKey={config.yAxis} nameKey={config.xAxis} outerRadius="78%" stroke="#000" strokeWidth={2} label={({ name, percent }) => `${String(name)} ${((percent || 0) * 100).toFixed(0)}%`}>
                            {data.map((_, i) => <Cell key={i} fill={SLICES[i % SLICES.length]} />)}
                        </Pie>
                        <Tooltip content={<ChartTooltip />} />
                    </PieChart>
                ) : config.type === 'line' ? (
                    <LineChart data={data} margin={margin}>{frame}<Line type="monotone" dataKey={config.yAxis} stroke="#b8b0ff" strokeWidth={2} dot={false} activeDot={{ r: 5 }} /></LineChart>
                ) : config.type === 'area' ? (
                    <AreaChart data={data} margin={margin}>{frame}<Area type="monotone" dataKey={config.yAxis} stroke="#b8b0ff" strokeWidth={2} fill="#b8b0ff" fillOpacity={0.18} /></AreaChart>
                ) : (
                    <BarChart data={data} margin={margin}>{frame}<Bar dataKey={config.yAxis} fill="#b8b0ff" radius={[6, 6, 0, 0]} maxBarSize={56} /></BarChart>
                )}
            </ResponsiveContainer>
        </div>
    );
}

function SharedTable({ rows }: { rows: Row[] }) {
    const all = Object.keys(rows[0]);
    const columns = all.slice(0, MAX_COLUMNS);
    return (
        <>
            <div className="max-h-[560px] overflow-auto">
                <table className="data-table">
                    <thead><tr>{columns.map((column) => <th key={column} className="font-mono">{column}</th>)}</tr></thead>
                    <tbody>
                        {rows.map((row, i) => (
                            <tr key={i}>
                                {columns.map((column) => <td key={column} className="max-w-[320px] truncate whitespace-nowrap tabular-nums !text-[var(--foreground)]" title={cell(row[column])}>{cell(row[column])}</td>)}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="mt-4 text-sm text-[var(--muted-foreground)]">{rows.length} {rows.length === 1 ? 'row' : 'rows'}{all.length > columns.length && `, first ${columns.length} of ${all.length} columns`}</p>
        </>
    );
}

import type { TooltipEntry } from '@/types';

/** The box that follows the pointer over a chart. */
export function ChartTooltip({ active, payload, label, title, format }: {
    active?: boolean;
    payload?: TooltipEntry[];
    label?: string;
    title?: (label: string, row: Record<string, unknown>) => React.ReactNode;
    format?: (value: number, name: string) => string;
}) {
    if (!active || !payload?.length || label === undefined) return null;
    return (
        <div className="max-w-64 rounded-2xl border border-[var(--border)] bg-[var(--popover)] px-4 py-3 text-sm shadow-[var(--shadow-lg)]">
            <div className="mb-1.5 text-[var(--muted-foreground)]">{title ? title(label, payload[0].payload) : label}</div>
            {payload.map((entry) => (
                <div key={entry.name} className="flex items-center gap-2">
                    <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: entry.color }} />
                    <span className="text-[var(--muted-foreground)]">{entry.name}</span>
                    <span className="ml-auto pl-4 font-semibold tabular-nums">
                        {format ? format(Number(entry.value), entry.name) : Number(entry.value).toLocaleString('en-IN')}
                    </span>
                </div>
            ))}
        </div>
    );
}

export const shortDate = (value: string) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export const AXIS = { stroke: 'var(--muted)', fontSize: 13, tickLine: false, axisLine: false } as const;

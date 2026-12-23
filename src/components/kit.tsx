import React from 'react';
import { Rocket } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The layout pieces every screen is built from: page heading, panels, chips, status dots,
 * number strips and meters. None of them hold state, so server and client pages can both use them.
 */

export type Tone = 'live' | 'warn' | 'error' | 'info' | 'accent' | 'idle';

const DOT: Record<Tone, string> = {
    live: 'bg-[var(--success)]',
    warn: 'bg-[var(--warning)]',
    error: 'bg-[var(--error)]',
    info: 'bg-[var(--info)]',
    accent: 'bg-[var(--primary)]',
    idle: 'bg-[var(--muted)]',
};

export function Dot({ tone = 'idle', pulse, className }: { tone?: Tone; pulse?: boolean; className?: string }) {
    return (
        <span
            aria-hidden="true"
            className={cn('inline-block h-2 w-2 shrink-0 rounded-full', DOT[tone], pulse && 'animate-pulse-glow', className)}
        />
    );
}

export function Status({ tone, pulse, children, className }: { tone: Tone; pulse?: boolean; children: React.ReactNode; className?: string }) {
    return (
        <span className={cn('inline-flex items-center gap-2 whitespace-nowrap text-sm font-semibold text-[var(--foreground)]', className)}>
            <Dot tone={tone} pulse={pulse} />
            {children}
        </span>
    );
}

export function Chip({ tone, pulse, children, className }: { tone?: Tone; pulse?: boolean; children: React.ReactNode; className?: string }) {
    return (
        <span
            className={cn(
                'inline-flex w-fit items-center gap-2 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--secondary)] px-3.5 py-1.5 text-sm font-semibold text-[var(--foreground)]',
                className
            )}
        >
            {tone && <Dot tone={tone} pulse={pulse} />}
            {children}
        </span>
    );
}

type PanelTone = 'ink' | 'glass' | 'night' | 'corner' | 'blue' | 'lavender' | 'danger';

const PANEL: Record<PanelTone, string> = {
    ink: '',
    glass: 'panel-glass',
    night: 'panel-night on-dark',
    corner: 'panel-corner on-dark',
    blue: 'panel-blue on-dark',
    lavender: 'panel-lavender',
    danger: 'panel-danger',
};

export function Panel({
    tone = 'ink',
    as: Tag = 'section',
    className,
    children,
    ...rest
}: {
    tone?: PanelTone;
    as?: 'section' | 'div' | 'article' | 'aside' | 'li';
} & React.HTMLAttributes<HTMLElement>) {
    return (
        <Tag className={cn('panel min-w-0 p-5 sm:p-7', PANEL[tone], className)} {...rest}>
            {children}
        </Tag>
    );
}

export function PanelTitle({ children, sub, action, className, as: Tag = 'h2' }: {
    children: React.ReactNode;
    sub?: React.ReactNode;
    action?: React.ReactNode;
    className?: string;
    as?: 'h2' | 'h3';
}) {
    return (
        <div className={cn('flex flex-wrap items-start justify-between gap-x-4 gap-y-3', className)}>
            <div className="min-w-0">
                <Tag className="font-mono text-xl font-semibold tracking-tight text-[var(--foreground)] sm:text-[1.375rem]">{children}</Tag>
                {sub && <p className="mt-1 text-[0.9375rem] text-[var(--muted-foreground)]">{sub}</p>}
            </div>
            {action}
        </div>
    );
}

/** Small label above a big number. */
export function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
    return <p className={cn('font-mono text-sm text-[var(--muted-foreground)]', className)}>{children}</p>;
}

export function PageHead({ label, title, lead, actions, className }: {
    label?: React.ReactNode;
    title: React.ReactNode;
    lead?: React.ReactNode;
    actions?: React.ReactNode;
    className?: string;
}) {
    return (
        <header className={cn('grid gap-x-10 gap-y-3 lg:grid-cols-[minmax(0,200px)_minmax(0,1fr)]', className)}>
            <p className="min-w-0 truncate font-mono text-sm text-[var(--muted-foreground)] lg:pt-4">{label}</p>
            <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-5">
                <div className="min-w-0">
                    <h1 className="break-words text-[2.5rem] font-extrabold leading-[1.05] tracking-[-0.045em] sm:text-[3.5rem]">{title}</h1>
                    {lead && <p className="mt-4 max-w-2xl text-lg leading-relaxed text-[var(--muted-foreground)]">{lead}</p>}
                </div>
                {actions && <div className="flex flex-wrap items-center gap-3">{actions}</div>}
            </div>
        </header>
    );
}

export function PageBody({ children, className }: { children: React.ReactNode; className?: string }) {
    return (
        <div className={cn('mx-auto grid w-full max-w-[1240px] grid-cols-[minmax(0,1fr)] gap-8 px-4 pb-16 pt-8 sm:px-8 md:gap-10 md:pt-10 lg:px-10', className)}>
            {children}
        </div>
    );
}

export interface StatItem {
    value: React.ReactNode;
    label: React.ReactNode;
    tone?: Tone;
}

const TEXT: Record<Tone, string> = {
    live: 'text-[var(--success)]',
    warn: 'text-[var(--warning)]',
    error: 'text-[var(--error)]',
    info: 'text-[var(--info)]',
    accent: 'text-[var(--primary)]',
    idle: '',
};

export function StatStrip({ items, className }: { items: StatItem[]; className?: string }) {
    return (
        <Panel tone="glass" as="div" className={cn('grid grid-cols-2 gap-x-4 gap-y-6 sm:flex', className)}>
            {items.map((item, i) => (
                <div key={i} className="min-w-0 flex-1">
                    <p className={cn('truncate font-display text-[1.75rem] font-extrabold leading-tight tracking-[-0.03em]', item.tone && TEXT[item.tone])}>{item.value}</p>
                    <p className="mt-0.5 text-[0.9375rem] text-[var(--muted-foreground)]">{item.label}</p>
                </div>
            ))}
        </Panel>
    );
}

const STOPS = [[255, 90, 95], [255, 159, 67], [255, 209, 102], [134, 214, 130], [34, 197, 94]];

function tickColor(at: number): string {
    const pos = at * (STOPS.length - 1);
    const i = Math.min(STOPS.length - 2, Math.floor(pos));
    const mix = STOPS[i].map((from, c) => Math.round(from + (STOPS[i + 1][c] - from) * (pos - i)));
    return `rgb(${mix.join(' ')})`;
}

/** A score from 0 to 100 as a row of ticks, red to green. The number beside it carries the value. */
export function MeterTicks({ percent, count = 40, height = 34 }: { percent: number; count?: number; height?: number }) {
    const lit = Math.round((Math.max(0, Math.min(100, percent)) / 100) * count);
    return (
        <div aria-hidden="true" className="flex items-end justify-between" style={{ height }}>
            {Array.from({ length: count }, (_, i) => (
                <span
                    key={i}
                    className="w-[3px] rounded-[2px]"
                    style={i < lit
                        ? { height: '100%', background: tickColor(i / (count - 1)) }
                        : { height: '42%', background: 'var(--tick-off)' }}
                />
            ))}
        </div>
    );
}

export function BarRow({ name, value, percent, className }: { name: React.ReactNode; value: React.ReactNode; percent: number; className?: string }) {
    return (
        <div className={cn('grid gap-2', className)}>
            <div className="flex justify-between gap-3 text-[0.9375rem]">
                <span className="min-w-0 truncate text-[var(--muted-foreground)]">{name}</span>
                <span className="shrink-0 font-semibold tabular-nums">{value}</span>
            </div>
            <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-[var(--secondary)]">
                <div className="h-2 rounded-full bg-[var(--primary)]" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
            </div>
        </div>
    );
}

/** Name on the left, value on the right. */
export function KeyRow({ name, children, className }: { name: React.ReactNode; children: React.ReactNode; className?: string }) {
    return (
        <div className={cn('flex items-baseline justify-between gap-4 text-[0.9375rem]', className)}>
            <span className="shrink-0 text-[var(--muted-foreground)]">{name}</span>
            <span className="min-w-0 truncate text-right font-semibold">{children}</span>
        </div>
    );
}

export function IconTile({ children, className }: { children: React.ReactNode; className?: string }) {
    return (
        <span className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-[var(--secondary)] text-[var(--primary)] [&_svg]:h-5 [&_svg]:w-5', className)}>
            {children}
        </span>
    );
}

export function Brand({ className }: { className?: string }) {
    return (
        <span className={cn('inline-flex items-center gap-2.5 text-[var(--foreground)]', className)}>
            <Rocket className="h-6 w-6" strokeWidth={1.8} aria-hidden="true" />
            <span className="font-display text-xl font-extrabold tracking-[-0.03em]">Deployify</span>
        </span>
    );
}

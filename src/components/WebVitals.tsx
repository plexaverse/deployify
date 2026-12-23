import React from 'react';
import type { LighthouseMetrics } from '@/types';
import { getLCPStatus, getFIDStatus, getCLSStatus, getScoreStatus, type MetricStatus } from '@/lib/performance/thresholds';
import { Dot, MeterTicks, Panel, PanelTitle } from '@/components/kit';

const WORD: Record<MetricStatus, { text: string; tone: 'live' | 'warn' | 'error' }> = {
    good: { text: 'Good', tone: 'live' },
    average: { text: 'Could be better', tone: 'warn' },
    poor: { text: 'Slow', tone: 'error' },
};

/** The Lighthouse result Deployify measures after a deploy. Shows nothing when there is none. */
export function WebVitals({ metrics }: { metrics?: LighthouseMetrics | null }) {
    if (!metrics) return null;

    const score = metrics.performanceScore ?? 0;
    const rows: { name: string; value: string; status: MetricStatus }[] = [];
    if (metrics.lcp != null) rows.push({ name: 'Main content shows (LCP)', value: `${(metrics.lcp / 1000).toFixed(1)} s`, status: getLCPStatus(metrics.lcp) });
    if (metrics.fid != null) rows.push({ name: 'First tap answers (FID)', value: `${Math.round(metrics.fid)} ms`, status: getFIDStatus(metrics.fid) });
    if (metrics.cls != null) rows.push({ name: 'Layout moves (CLS)', value: metrics.cls.toFixed(3), status: getCLSStatus(metrics.cls) });

    return (
        <Panel>
            <PanelTitle sub="Measured after the last deploy">Performance</PanelTitle>
            <p className="mt-6 flex items-baseline gap-3">
                <span className="font-display text-5xl font-extrabold tracking-[-0.045em]">{Math.round(score * 100)}</span>
                <span className="text-[var(--muted-foreground)]">of 100. {WORD[getScoreStatus(score)].text}</span>
            </p>
            <div className="mt-4"><MeterTicks percent={score * 100} /></div>
            <ul className="mt-6 grid gap-3">
                {rows.map((row) => (
                    <li key={row.name} className="flex items-center gap-3 text-[0.9375rem]">
                        <Dot tone={WORD[row.status].tone} />
                        <span className="min-w-0 flex-1 text-[var(--muted-foreground)]">{row.name}</span>
                        <span className="shrink-0 font-semibold tabular-nums">{row.value}<span className="sr-only">, {WORD[row.status].text}</span></span>
                    </li>
                ))}
            </ul>
        </Panel>
    );
}

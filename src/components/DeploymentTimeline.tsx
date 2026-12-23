import { Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Deployment } from '@/types';

const STEPS = [
    { id: 'queued', label: 'Queued' },
    { id: 'building', label: 'Building' },
    { id: 'deploying', label: 'Deploying' },
    { id: 'ready', label: 'Live' },
];

/** Where a deployment is between the push and going live. */
export function DeploymentTimeline({ deployment }: { deployment: Deployment }) {
    const stopped = deployment.status === 'error' || deployment.status === 'cancelled';
    const current = STEPS.findIndex((step) => step.id === deployment.status);

    if (stopped) {
        return (
            <div className={cn('flex items-start gap-3 rounded-2xl border px-4 py-3', deployment.status === 'error' ? 'border-[var(--error)]/35 bg-[var(--error-bg)] text-[var(--error)]' : 'border-[var(--border)] text-[var(--muted-foreground)]')}>
                <X className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <p className="min-w-0 break-words">
                    {deployment.status === 'error' ? deployment.errorMessage || 'The deploy failed. The log below shows where it stopped.' : 'This deploy was cancelled.'}
                </p>
            </div>
        );
    }

    return (
        <ol className="grid grid-cols-4 gap-2">
            {STEPS.map((step, index) => {
                const done = index < current || deployment.status === 'ready';
                const active = index === current && !done;
                return (
                    <li key={step.id} className="grid gap-2" aria-current={active ? 'step' : undefined}>
                        <span className={cn('h-1.5 rounded-full bg-[var(--secondary)]', done && 'bg-[var(--success)]', active && 'animate-pulse-glow bg-[var(--warning)]')} />
                        <span className={cn('flex items-center gap-1.5 text-sm', done || active ? 'font-semibold' : 'text-[var(--muted-foreground)]')}>
                            {done && <Check className="h-3.5 w-3.5 text-[var(--success)]" aria-hidden="true" />}
                            {step.label}
                        </span>
                    </li>
                );
            })}
        </ol>
    );
}

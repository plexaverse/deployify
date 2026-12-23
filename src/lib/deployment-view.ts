import type { Deployment } from '@/types';

/** How a deployment is worded and coloured on screen. */
export function deploymentStatus(status: string | undefined): { label: string; tone: 'live' | 'warn' | 'error' | 'idle'; pulse?: boolean } {
    switch (status) {
        case 'ready': return { label: 'Live', tone: 'live' };
        case 'building': return { label: 'Building', tone: 'warn', pulse: true };
        case 'deploying': return { label: 'Deploying', tone: 'warn', pulse: true };
        case 'error': return { label: 'Failed', tone: 'error' };
        case 'cancelled': return { label: 'Cancelled', tone: 'idle' };
        case 'queued': return { label: 'Queued', tone: 'idle', pulse: true };
        default: return { label: 'Not deployed', tone: 'idle' };
    }
}

export const isRunning = (deployment: Pick<Deployment, 'status'>) =>
    ['queued', 'building', 'deploying'].includes(deployment.status);

export function ago(value: Date | string | number | null | undefined, now = Date.now()): string {
    if (!value) return '';
    const seconds = Math.max(0, Math.floor((now - new Date(value).getTime()) / 1000));
    if (!Number.isFinite(seconds)) return '';
    if (seconds < 60) return 'just now';
    const steps: [number, string][] = [[86400 * 365, 'year'], [86400 * 30, 'month'], [86400 * 7, 'week'], [86400, 'day'], [3600, 'hour'], [60, 'min']];
    const [size, unit] = steps.find(([step]) => seconds >= step)!;
    const count = Math.floor(seconds / size);
    return `${count} ${unit}${count === 1 || unit === 'min' ? '' : 's'} ago`;
}

export function dateTime(value: Date | string | number): string {
    return new Date(value).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Commit messages can run to many lines. Lists show the first. */
export const commitTitle = (deployment: Pick<Deployment, 'gitCommitMessage'>) =>
    (deployment.gitCommitMessage || '').split('\n')[0].trim() || 'No commit message';

export const shortSha = (deployment: Pick<Deployment, 'gitCommitSha'>) => (deployment.gitCommitSha || '').slice(0, 7);

export const hostOf = (url: string | null | undefined) => (url || '').replace(/^https?:\/\//, '').replace(/\/$/, '');

/** Share of finished deployments that went live, or null when none have finished. */
export function successRate(deployments: Pick<Deployment, 'status'>[]): { percent: number; ready: number; finished: number } | null {
    const finished = deployments.filter((d) => d.status === 'ready' || d.status === 'error');
    if (finished.length === 0) return null;
    const ready = finished.filter((d) => d.status === 'ready').length;
    return { percent: Math.round((ready / finished.length) * 100), ready, finished: finished.length };
}

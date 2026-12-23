'use client';

import { useState } from 'react';
import { Check, ExternalLink, FileText, RotateCcw, X } from 'lucide-react';
import { toast } from 'sonner';
import { DeploymentLogsModal } from '@/components/DeploymentLogsModal';
import { RollbackModal } from '@/components/RollbackModal';
import { StatusBadge } from '@/components/StatusBadge';
import { buttonVariants } from '@/components/ui/button';
import { toastActionResult } from '@/lib/action-toast';
import { ago, commitTitle, dateTime, isRunning, shortSha } from '@/lib/deployment-view';
import { formatDuration } from '@/lib/utils';
import { useStore } from '@/store';
import type { Deployment } from '@/types';

/** What can be done to a deployment, shared by the overview and the deployments page. */
export function useDeploymentActions(projectId: string | undefined) {
    const { currentDeployments, fetchProjectDetails, cancelDeployment, redeployProject, rollbackDeployment, setRollbackDeployment } = useStore();

    const redeploy = async (force = false) => {
        if (!projectId) return;
        const toastId = toast.loading(force ? 'Starting a build without the cache...' : 'Starting a deploy...');
        toastActionResult(toastId, await redeployProject(projectId, force), {
            success: 'Deploy started',
            failure: 'Could not start the deploy',
        });
    };

    const cancel = async (deploymentId: string) => {
        if (!projectId) return;
        const toastId = toast.loading('Cancelling...');
        toastActionResult(toastId, await cancelDeployment(projectId, deploymentId), {
            success: 'Deploy cancelled',
            failure: 'Could not cancel the deploy',
        });
    };

    const askRollback = (deploymentId: string) => {
        const deployment = currentDeployments.find((d) => d.id === deploymentId);
        if (deployment) setRollbackDeployment(deployment);
    };

    const confirmRollback = async () => {
        if (!projectId || !rollbackDeployment?.cloudRunRevision) return;
        const toastId = toast.loading('Rolling back...');
        try {
            const response = await fetch(`/api/projects/${projectId}/rollback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ revisionName: rollbackDeployment.cloudRunRevision }),
            });
            if (response.ok) {
                toast.success('Traffic is moving to that version', { id: toastId });
                fetchProjectDetails(projectId);
                setRollbackDeployment(null);
            } else {
                const body = await response.json().catch(() => ({}));
                toast.error(body.error || 'Could not roll back', { id: toastId });
            }
        } catch (error) {
            console.error('Failed to roll back:', error);
            toast.error('Could not roll back', { id: toastId });
        }
    };

    return { redeploy, cancel, askRollback, confirmRollback };
}

/** The build log and roll back dialogs that belong to the buttons in the table. */
export function DeploymentDialogs({ projectId }: { projectId: string }) {
    const { currentDeployments, selectedLogsId, setSelectedLogsId, rollbackDeployment, setRollbackDeployment } = useStore();
    const { confirmRollback } = useDeploymentActions(projectId);
    const selected = currentDeployments.find((d) => d.id === selectedLogsId);

    return (
        <>
            {selected && <DeploymentLogsModal deployment={selected} isOpen onClose={() => setSelectedLogsId(null)} />}
            {rollbackDeployment && (
                <RollbackModal deployment={rollbackDeployment} isOpen onClose={() => setRollbackDeployment(null)} onConfirm={confirmRollback} />
            )}
        </>
    );
}

export const canRollBack = (d: Deployment) => d.status === 'ready' && d.type === 'production' && !!d.cloudRunRevision;

export function DeploymentTable({ deployments, projectId }: { deployments: Deployment[]; projectId: string }) {
    const { setSelectedLogsId } = useStore();
    const { cancel, askRollback } = useDeploymentActions(projectId);
    const [copied, setCopied] = useState<string | null>(null);

    const copySha = async (deployment: Deployment) => {
        try {
            await navigator.clipboard.writeText(deployment.gitCommitSha);
            setCopied(deployment.id);
            setTimeout(() => setCopied(null), 2000);
        } catch {
            toast.error('Could not copy');
        }
    };

    const iconButton = buttonVariants({ variant: 'ghost', size: 'icon', className: 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]' });

    return (
        <ul className="divide-y divide-[var(--border)]">
            {deployments.map((deployment) => (
                <li key={deployment.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_7rem_auto_auto]">
                    <div className="min-w-0">
                        <p className="truncate font-semibold" title={commitTitle(deployment)}>{commitTitle(deployment)}</p>
                        <p className="mt-0.5 flex min-w-0 items-center gap-2 text-sm text-[var(--muted-foreground)]">
                            <span className="min-w-0 truncate font-mono">{deployment.gitBranch}</span>
                            <button
                                type="button"
                                onClick={() => copySha(deployment)}
                                className="flex shrink-0 items-center gap-1 font-mono hover:text-[var(--foreground)]"
                                aria-label={`Copy commit ${shortSha(deployment)}`}
                            >
                                {shortSha(deployment)}
                                {copied === deployment.id && <Check className="h-3.5 w-3.5 text-[var(--success)]" />}
                            </button>
                            {deployment.type === 'preview' && <span className="shrink-0">{deployment.pullRequestNumber ? `Preview #${deployment.pullRequestNumber}` : 'Preview'}</span>}
                        </p>
                    </div>

                    <StatusBadge status={deployment.status} className="justify-self-end md:justify-self-start" />

                    <p className="text-sm text-[var(--muted-foreground)] md:w-28 md:text-right" title={dateTime(deployment.createdAt)}>
                        {ago(deployment.createdAt)}
                        {!!deployment.buildDurationMs && <span className="ml-2 tabular-nums md:ml-0 md:block">{formatDuration(deployment.buildDurationMs)}</span>}
                    </p>

                    <div className="flex items-center justify-end gap-1 md:min-w-[120px]">
                        {canRollBack(deployment) && (
                            <button type="button" className={iconButton} onClick={() => askRollback(deployment.id)} aria-label={`Roll back to ${shortSha(deployment)}`} title="Roll back to this version">
                                <RotateCcw className="h-[18px] w-[18px]" />
                            </button>
                        )}
                        {isRunning(deployment) && (
                            <button type="button" className={iconButton} onClick={() => cancel(deployment.id)} aria-label={`Cancel deploy ${shortSha(deployment)}`} title="Cancel this deploy">
                                <X className="h-[18px] w-[18px]" />
                            </button>
                        )}
                        <button type="button" className={iconButton} onClick={() => setSelectedLogsId(deployment.id)} aria-label={`Build log for ${shortSha(deployment)}`} title="Build log">
                            <FileText className="h-[18px] w-[18px]" />
                        </button>
                        {deployment.url && (
                            <a className={iconButton} href={deployment.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${shortSha(deployment)}`} title="Open">
                                <ExternalLink className="h-[18px] w-[18px]" />
                            </a>
                        )}
                    </div>
                </li>
            ))}
        </ul>
    );
}

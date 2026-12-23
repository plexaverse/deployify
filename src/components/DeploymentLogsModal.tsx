'use client';

import { useCallback, useEffect, useState } from 'react';
import { BuildLogViewer } from '@/components/BuildLogViewer';
import { DeploymentTimeline } from '@/components/DeploymentTimeline';
import { StatusBadge } from '@/components/StatusBadge';
import { Modal } from '@/components/ui/modal';
import { commitTitle, shortSha } from '@/lib/deployment-view';
import type { Deployment } from '@/types';

interface DeploymentLogsModalProps {
    deployment: Deployment;
    isOpen: boolean;
    onClose: () => void;
}

export function DeploymentLogsModal({ deployment, isOpen, onClose }: DeploymentLogsModalProps) {
    const [logs, setLogs] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchLogs = useCallback(async (isPolling = false) => {
        if (!deployment.id || !deployment.projectId) return;

        if (!isPolling) setLoading(true);
        // Always clear error when manually fetching or retrying to ensure UI updates
        if (!isPolling) setError(null);

        try {
            const res = await fetch(`/api/projects/${deployment.projectId}/deployments/${deployment.id}/logs`);
            const data = await res.json();
            if (res.ok) {
                setLogs(data.logs);
            } else {
                if (!isPolling) setError(data.error || 'Failed to fetch logs');
            }
        } catch {
            if (!isPolling) setError('Failed to fetch logs');
        } finally {
            if (!isPolling) setLoading(false);
        }
    }, [deployment.projectId, deployment.id]);

    useEffect(() => {
        let interval: NodeJS.Timeout;

        if (isOpen && deployment.id && deployment.projectId) {
            fetchLogs();

            // Poll if building or queued
            if (deployment.status === 'building' || deployment.status === 'queued') {
                interval = setInterval(() => fetchLogs(true), 3000);
            }
        } else {
            setLogs(null);
            setError(null);
        }

        return () => {
            if (interval) clearInterval(interval);
        };
    }, [isOpen, deployment.id, deployment.projectId, deployment.status, fetchLogs]);

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            size="xl"
            title="Build log"
            lead={
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <StatusBadge status={deployment.status} />
                    <span className="min-w-0 truncate">{commitTitle(deployment)}</span>
                    <span className="font-mono text-sm">{shortSha(deployment)}</span>
                </span>
            }
            className="h-[88vh]"
            bodyClassName="flex flex-col gap-5 overflow-hidden"
        >
            <DeploymentTimeline deployment={deployment} />
            <BuildLogViewer logs={logs} status={deployment.status} loading={loading && !logs} error={error} onRetry={() => fetchLogs()} />
        </Modal>
    );
}

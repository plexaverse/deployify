'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Panel, PanelTitle } from '@/components/kit';
import { Button } from '@/components/ui/button';

interface Recommendation {
    type: 'upgrade' | 'downgrade' | 'optimize';
    resource: 'cpu' | 'memory' | 'disk';
    currentTier: string;
    recommendedTier: string;
    reason: string;
    estimatedSavings?: string;
    performanceGain?: string;
}

interface StorageRecommendation {
    storageId: string;
    storageName: string;
    recommendations: Recommendation[];
}

/** Sizes worth changing for the project's databases. Shows nothing when there is nothing to change. */
export function ResourceAdvisor({ projectId }: { projectId: string }) {
    const [items, setItems] = useState<StorageRecommendation[]>([]);

    useEffect(() => {
        fetch(`/api/projects/${projectId}/recommendations`)
            .then((response) => response.json())
            .then((data) => { if (data.success) setItems(data.recommendations || []); })
            .catch((error) => console.error('Failed to fetch recommendations:', error));
    }, [projectId]);

    const apply = (storageId: string, rec: Recommendation) => {
        toast.promise(
            fetch(`/api/projects/${projectId}/storage`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ storageId, metadata: { tier: rec.recommendedTier } }),
            }).then((response) => {
                if (!response.ok) throw new Error('rejected');
            }),
            { loading: 'Changing the size...', success: 'Size changed', error: 'Could not change the size' }
        );
    };

    const rows = items.flatMap((storage) => storage.recommendations.map((rec) => ({ storage, rec })));
    if (rows.length === 0) return null;

    return (
        <Panel>
            <PanelTitle sub="Based on how much of each database is being used">Suggested sizes</PanelTitle>
            <ul className="mt-6 divide-y divide-[var(--border)]">
                {rows.map(({ storage, rec }, index) => (
                    <li key={`${storage.storageId}-${index}`} className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
                        <div className="min-w-0 flex-1 basis-72">
                            <p className="font-semibold">{storage.storageName}</p>
                            <p className="mt-0.5 text-[0.9375rem] text-[var(--muted-foreground)]">{rec.reason}</p>
                            <p className="mt-1.5 text-sm">
                                <span className="font-mono">{rec.currentTier}</span> to <span className="font-mono">{rec.recommendedTier}</span>
                                {rec.estimatedSavings && <span className="ml-3 text-[var(--success)]">Saves about {rec.estimatedSavings} a month</span>}
                            </p>
                        </div>
                        <Button variant="secondary" size="sm" onClick={() => apply(storage.storageId, rec)}>Change size</Button>
                    </li>
                ))}
            </ul>
        </Panel>
    );
}

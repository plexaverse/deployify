'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Panel, PanelTitle } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useStore } from '@/store';

interface BranchEnvironments {
    branch: string;
    envTarget: 'production' | 'preview';
}

interface BranchDeploymentsSettingsProps {
    projectId: string;
    onUpdate?: () => void;
}

export function BranchDeploymentsSettings({
    projectId,
    onUpdate,
}: BranchDeploymentsSettingsProps) {
    const { currentProject, updateBranchSettings: updateStoreBranchSettings } = useStore();
    const branches = currentProject?.autodeployBranches || [];
    const branchEnvironments = (currentProject?.branchEnvironments as unknown as BranchEnvironments[]) || [];

    const [newBranch, setNewBranch] = useState('');
    const [loading, setLoading] = useState(false);

    // Helper to call store action
    const updateBranches = async (updatedBranches: string[], updatedEnvironments: BranchEnvironments[]) => {
        setLoading(true);
        try {
            const success = await updateStoreBranchSettings(projectId, {
                autodeployBranches: updatedBranches,
                branchEnvironments: updatedEnvironments,
            });

            if (success) {
                toast.success('Branch settings updated');
                if (onUpdate) onUpdate();
            } else {
                toast.error('Failed to update branch settings');
            }
        } catch (error) {
            console.error('Failed to update branches:', error);
            toast.error('Failed to update branch settings');
        } finally {
            setLoading(false);
        }
    };

    const handleAddBranch = async () => {
        if (!newBranch.trim()) return;

        const branchToAdd = newBranch.trim();

        if (branches.includes(branchToAdd)) {
            toast.error('Branch already added');
            return;
        }

        const updatedBranches = [...branches, branchToAdd];
        // Default new branch to preview, unless it already exists in mapping
        const updatedEnvironments = [...branchEnvironments];
        if (!updatedEnvironments.find((be: BranchEnvironments) => be.branch === branchToAdd)) {
            updatedEnvironments.push({ branch: branchToAdd, envTarget: 'preview' });
        }

        await updateBranches(updatedBranches, updatedEnvironments);
        setNewBranch('');
    };

    const handleRemoveBranch = async (branchToRemove: string) => {
        const updatedBranches = branches.filter((b: string) => b !== branchToRemove);
        const updatedEnvironments = branchEnvironments.filter((be: BranchEnvironments) => be.branch !== branchToRemove);
        await updateBranches(updatedBranches, updatedEnvironments);
    };

    const handleEnvironmentChange = async (branch: string, envTarget: string) => {
        const target = envTarget as 'production' | 'preview';
        const updatedEnvironments = branchEnvironments.map((be: BranchEnvironments) =>
            be.branch === branch ? { ...be, envTarget: target } : be
        );

        if (!updatedEnvironments.find((be: BranchEnvironments) => be.branch === branch)) {
            updatedEnvironments.push({ branch, envTarget: target });
        }

        await updateBranches(branches, updatedEnvironments);
    };

    const getEnvTarget = (branch: string) => {
        const env = branchEnvironments.find((be: BranchEnvironments) => be.branch === branch);
        return env?.envTarget || 'preview';
    };

    return (
        <Panel id="branches">
            <PanelTitle sub={`${currentProject?.defaultBranch || 'The default branch'} always deploys. Add others here.`}>Branches</PanelTitle>
            <div className="mt-6 grid gap-5">
                {branches.length > 0 && (
                    <ul className="divide-y divide-[var(--border)]">
                        {branches.map((branch: string) => (
                            <li key={branch} className="grid gap-3 py-4 first:pt-0">
                                <div className="flex items-center justify-between gap-3">
                                    <span className="min-w-0 truncate font-mono">{branch}</span>
                                    <Button variant="ghost" size="icon" onClick={() => handleRemoveBranch(branch)} disabled={loading} aria-label={`Remove ${branch}`} title="Remove" className="text-[var(--muted-foreground)] hover:text-[var(--error)]">
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                                <SegmentedControl
                                    className="w-full"
                                    options={[{ value: 'preview', label: 'Preview' }, { value: 'production', label: 'Production' }]}
                                    value={getEnvTarget(branch)}
                                    onChange={(v) => handleEnvironmentChange(branch, v)}
                                />
                            </li>
                        ))}
                    </ul>
                )}
                <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); handleAddBranch(); }}>
                    <Input type="text" aria-label="Branch name" value={newBranch} onChange={(e) => setNewBranch(e.target.value)} placeholder="staging" className="font-mono" />
                    <Button type="submit" variant="secondary" disabled={!newBranch.trim()} loading={loading}>Add branch</Button>
                </form>
            </div>
        </Panel>
    );
}

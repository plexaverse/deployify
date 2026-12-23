'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Panel, PanelTitle } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useStore } from '@/store';

interface ResourceSettingsProps {
    projectId: string;
    onUpdate?: () => void;
}

const CPU_OPTIONS = [1, 2, 4];
const MEMORY_OPTIONS = ['256Mi', '512Mi', '1Gi', '2Gi', '4Gi'];

export function ResourceSettings({ projectId, onUpdate }: ResourceSettingsProps) {
    const { currentProject, updateProjectResources } = useStore();
    const initialResources = currentProject?.resources;

    const [cpu, setCpu] = useState(initialResources?.cpu || 1);
    const [memory, setMemory] = useState(initialResources?.memory || '512Mi');
    const [minInstances, setMinInstances] = useState(initialResources?.minInstances || 0);
    const [maxInstances, setMaxInstances] = useState(initialResources?.maxInstances || 10);
    const [saving, setSaving] = useState(false);

    const handleSave = async () => {
        // Client-side validation
        if (maxInstances <= 0) {
            toast.error('Max instances must be greater than 0');
            return;
        }

        if (maxInstances < minInstances) {
            toast.error('Max instances cannot be less than min instances');
            return;
        }

        if (minInstances < 0) {
            toast.error('Min instances must be 0 or greater');
            return;
        }

        setSaving(true);
        const toastId = toast.loading('Saving resource settings...');

        try {
            const success = await updateProjectResources(projectId, {
                cpu,
                memory,
                minInstances,
                maxInstances,
            });

            if (success) {
                toast.success('Resource settings saved', { id: toastId });
                if (onUpdate) onUpdate();
            } else {
                toast.error('Failed to save settings', { id: toastId });
            }
        } catch (error) {
            console.error('Failed to save settings:', error);
            toast.error('Failed to save settings', { id: toastId });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Panel id="compute">
            <PanelTitle sub="For each running copy of your app.">Compute</PanelTitle>
            <div className="mt-6 grid gap-6">
                <div className="grid gap-2">
                    <span className="text-[0.9375rem] font-semibold">CPU</span>
                    <SegmentedControl
                        className="w-full"
                        options={CPU_OPTIONS.map((opt) => ({ value: String(opt), label: `${opt} vCPU` }))}
                        value={String(cpu)}
                        onChange={(v) => setCpu(Number(v))}
                    />
                </div>
                <div className="grid gap-2">
                    <Label htmlFor="memory">Memory</Label>
                    <NativeSelect id="memory" value={memory} onChange={(e) => setMemory(e.target.value)}>
                        {MEMORY_OPTIONS.map((opt) => <option key={opt} value={opt}>{opt.replace('Mi', ' MB').replace('Gi', ' GB')}</option>)}
                    </NativeSelect>
                </div>
                <div className="grid grid-cols-2 gap-4">
                    <div className="grid content-start gap-2">
                        <Label htmlFor="min-instances">At least</Label>
                        <Input id="min-instances" type="number" min="0" value={minInstances} onChange={(e) => setMinInstances(parseInt(e.target.value) || 0)} />
                    </div>
                    <div className="grid content-start gap-2">
                        <Label htmlFor="max-instances">At most</Label>
                        <Input id="max-instances" type="number" min="1" value={maxInstances} onChange={(e) => setMaxInstances(parseInt(e.target.value) || 1)} />
                    </div>
                    <p className="col-span-2 text-sm text-[var(--muted-foreground)]">Copies running. With 0, the app sleeps when nobody visits and costs nothing.</p>
                </div>
                <Button variant="secondary" onClick={handleSave} loading={saving}>Save compute</Button>
            </div>
        </Panel>
    );
}

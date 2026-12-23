'use client';

import { useState } from 'react';
import { Panel, PanelTitle } from '@/components/kit';
import { NativeSelect } from '@/components/ui/native-select';
import { REGIONS } from '@/lib/regions';
import { useStore } from '@/store';

interface RegionSettingsProps {
    projectId: string;
    onUpdate?: () => void;
}

export function RegionSettings({ projectId, onUpdate }: RegionSettingsProps) {
    const { currentProject, updateProjectRegion } = useStore();
    const currentRegion = currentProject?.region;

    const [selectedRegion, setSelectedRegion] = useState(currentRegion || '');
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleRegionChange = async (newRegion: string) => {
        setSelectedRegion(newRegion);
        setSaving(true);
        setError(null);
        setSaved(false);

        try {
            const success = await updateProjectRegion(projectId, newRegion || null);

            if (success) {
                setSaved(true);
                if (onUpdate) onUpdate();
                // Hide the saved indicator after 2 seconds
                setTimeout(() => setSaved(false), 2000);
            } else {
                throw new Error('Failed to update region');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to update region');
        } finally {
            setSaving(false);
        }
    };

    // Google charges tier 2 regions a little more.
    const tier1Regions = REGIONS.filter((region) => region.tier === 1);
    const tier2Regions = REGIONS.filter((region) => region.tier === 2);

    return (
        <Panel id="region">
            <PanelTitle sub="Where your app runs. Pick one close to your visitors.">Region</PanelTitle>
            <div className="mt-6 grid gap-3">
                <NativeSelect
                    id="region-select"
                    aria-label="Region"
                    value={selectedRegion}
                    onChange={(e) => handleRegionChange(e.target.value)}
                    disabled={saving}
                >
                    <option value="">Default region</option>
                    <optgroup label="Tier 1, lower price">
                        {tier1Regions.map((region) => <option key={region.value} value={region.value}>{region.city} ({region.value})</option>)}
                    </optgroup>
                    <optgroup label="Tier 2">
                        {tier2Regions.map((region) => <option key={region.value} value={region.value}>{region.city} ({region.value})</option>)}
                    </optgroup>
                </NativeSelect>
                <p role="status" className="text-sm text-[var(--muted-foreground)]">
                    {error ? <span className="text-[var(--error)]">{error}</span>
                        : saving ? 'Saving...'
                            : saved ? <span className="text-[var(--success)]">Saved. It applies from the next deploy.</span>
                                : 'A change applies from the next deploy.'}
                </p>
            </div>
        </Panel>
    );
}

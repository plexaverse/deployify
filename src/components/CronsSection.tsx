'use client';

import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Panel, PanelTitle } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useStore } from '@/store';
import type { CronJobConfig } from '@/types';

interface CronsSectionProps {
    projectId: string;
    onUpdate?: () => void;
}

const PREDEFINED_SCHEDULES = [
    { label: 'Every minute', value: '* * * * *' },
    { label: 'Every 5 minutes', value: '*/5 * * * *' },
    { label: 'Every 15 minutes', value: '*/15 * * * *' },
    { label: 'Every hour', value: '0 * * * *' },
    { label: 'Every day', value: '0 0 * * *' },
    { label: 'Custom', value: 'custom' },
];

export function CronsSection({ projectId, onUpdate }: CronsSectionProps) {
    const {
        currentProject: project,
        updateProjectCrons,
    } = useStore();

    const [isAdding, setIsAdding] = useState(false);
    const [newPath, setNewPath] = useState('');
    const [scheduleType, setScheduleType] = useState(PREDEFINED_SCHEDULES[3].value);
    const [customSchedule, setCustomSchedule] = useState('0 0 * * *');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [cronToDelete, setCronToDelete] = useState<number | null>(null);

    const crons = project?.crons || [];

    const handleAdd = async () => {
        if (!newPath.trim()) {
            setError('Path is required');
            return;
        }

        const schedule = scheduleType === 'custom' ? customSchedule : scheduleType;

        if (!schedule.trim()) {
            setError('Schedule is required');
            return;
        }

        setError(null);
        setIsSubmitting(true);

        try {
            const newCron: CronJobConfig = {
                path: newPath.startsWith('/') ? newPath : `/${newPath}`,
                schedule: schedule.trim(),
            };

            const updatedCrons = [...crons, newCron];
            const success = await updateProjectCrons(projectId, updatedCrons);

            if (success) {
                setNewPath('');
                setIsAdding(false);
                toast.success('Cron job added');
                if (onUpdate) onUpdate();
            } else {
                toast.error('Failed to add cron job');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'An error occurred');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (cronToDelete === null) return;

        const updatedCrons = crons.filter((_, i) => i !== cronToDelete);
        const success = await updateProjectCrons(projectId, updatedCrons);

        if (success) {
            toast.success('Cron job deleted');
            if (onUpdate) onUpdate();
        } else {
            toast.error('Failed to delete cron job');
        }
        setCronToDelete(null);
    };

    return (
        <Panel id="cron-jobs">
            <PanelTitle
                sub="Deployify opens a path in your app on a schedule."
                action={!isAdding && <Button variant="secondary" size="sm" onClick={() => setIsAdding(true)}>Add a job</Button>}
            >
                Cron jobs
            </PanelTitle>

            {error && <p role="alert" className="mt-5 text-[var(--error)]">{error}</p>}

            {isAdding && (
                <form
                    className="mt-6 grid gap-5 rounded-[20px] border border-[var(--border)] bg-[var(--card)] p-5"
                    onSubmit={(e) => { e.preventDefault(); handleAdd(); }}
                >
                    <div className="grid gap-2">
                        <Label htmlFor="cron-path">Path</Label>
                        <Input id="cron-path" type="text" value={newPath} onChange={(e) => setNewPath(e.target.value)} placeholder="/api/cron/daily-report" className="font-mono" />
                        <p className="text-sm text-[var(--muted-foreground)]">It is opened with a GET request.</p>
                    </div>
                    <div className="grid gap-2">
                        <span className="text-[0.9375rem] font-semibold">How often</span>
                        <SegmentedControl options={PREDEFINED_SCHEDULES.map((s) => ({ value: s.value, label: s.label }))} value={scheduleType} onChange={setScheduleType} />
                    </div>
                    {scheduleType === 'custom' && (
                        <div className="grid gap-2">
                            <Label htmlFor="cron-custom">Cron expression, in UTC</Label>
                            <Input id="cron-custom" type="text" value={customSchedule} onChange={(e) => setCustomSchedule(e.target.value)} placeholder="0 0 * * *" className="font-mono" />
                            <p className="text-sm text-[var(--muted-foreground)]">Minute, hour, day of the month, month, day of the week.</p>
                        </div>
                    )}
                    <div className="flex justify-end gap-3">
                        <Button variant="ghost" type="button" onClick={() => setIsAdding(false)} disabled={isSubmitting}>Cancel</Button>
                        <Button type="submit" loading={isSubmitting}>Add job</Button>
                    </div>
                </form>
            )}

            {crons.length === 0 ? (
                !isAdding && <p className="mt-6 text-[var(--muted-foreground)]">No jobs yet.</p>
            ) : (
                <ul className="mt-6 divide-y divide-[var(--border)]">
                    {crons.map((cron, index) => (
                        <li key={index} className="flex items-center gap-4 py-3 first:pt-0 last:pb-0">
                            <span className="min-w-0 flex-1 truncate font-mono">{cron.path}</span>
                            <span className="shrink-0 font-mono text-sm text-[var(--muted-foreground)]">{cron.schedule}</span>
                            <Button variant="ghost" size="icon" onClick={() => setCronToDelete(index)} aria-label={`Delete the job for ${cron.path}`} title="Delete" className="text-[var(--muted-foreground)] hover:text-[var(--error)]">
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </li>
                    ))}
                </ul>
            )}

            <ConfirmationModal
                isOpen={cronToDelete !== null}
                onClose={() => setCronToDelete(null)}
                onConfirm={handleDelete}
                title="Delete this job?"
                description={<><strong className="font-mono text-[var(--foreground)]">{cronToDelete !== null ? crons[cronToDelete]?.path : ''}</strong> will no longer be opened on a schedule.</>}
                confirmText="Delete"
                variant="destructive"
            />
        </Panel>
    );
}

'use client';

import { useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { Dot, Status, type Tone } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { cityOf } from '@/lib/regions';
import { STORAGE_STATES, storageHealthOf, storageStateOf } from '@/lib/storage-state';
import { storageTypeName } from '@/lib/storage-types';
import { cn, getStorageEnvKey } from '@/lib/utils';
import type { StorageConfig } from '@/types';

export interface StorageIssue { id: string; label: string; detail?: string; tone: Tone; onClick?: () => void }
export interface StorageFact { label: string; detail?: string }
export interface StorageAction { label: string; onClick: () => void; busy?: boolean; danger?: boolean }

const USED_BY = { both: 'Production, previews', production: 'Production', preview: 'Previews' };

const PILL = 'inline-flex max-w-full items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--secondary)] px-3 py-1 text-left text-sm font-semibold';

/** One database: a line that is always there, and everything you can do with it under "Manage". */
export function StorageRow({ config, checking, issues, facts, groups, children }: {
    config: StorageConfig;
    checking: boolean;
    issues: StorageIssue[];
    facts: StorageFact[];
    groups: { name: string; actions: StorageAction[] }[];
    /** Panels that belong to this database, such as the form for a new password. */
    children?: React.ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const state = STORAGE_STATES[storageStateOf(config)];
    const latency = storageHealthOf(config)?.latency;
    const region = config.region || (config.metadata?.region as string | undefined);
    const stage = config.status === 'provisioning' && config.metadata?.ingestionStage;
    const panelId = `database-${config.id}`;

    return (
        <li className="py-5 first:pt-2 last:pb-0">
            <div className="grid items-center gap-x-5 gap-y-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,1fr)_9.5rem_auto]">
                <div className="min-w-0">
                    <h3 className="truncate font-semibold">{config.name}</h3>
                    {!config.metadata?.secretOnly && (
                        <p className="truncate font-mono text-sm text-[var(--muted-foreground)]">{getStorageEnvKey(config)}</p>
                    )}
                </div>
                <div className="min-w-0 text-[0.9375rem] text-[var(--muted-foreground)]">
                    <p>{storageTypeName(config.type)}</p>
                    {region && <p className="text-sm">{cityOf(region)}</p>}
                </div>
                <p className="text-[0.9375rem] text-[var(--muted-foreground)]">{USED_BY[config.environment] || config.environment}</p>
                <div>
                    {checking ? <Status tone="info" pulse>Checking</Status> : <Status tone={state.tone} pulse={config.status === 'provisioning'}>{state.text}</Status>}
                    {!!latency && <p className="ml-4 text-sm tabular-nums text-[var(--muted-foreground)]">{latency} ms</p>}
                    {!!stage && <p className="ml-4 text-sm text-[var(--muted-foreground)]">{String(stage).replace(/_/g, ' ').toLowerCase()}</p>}
                </div>
                <Button variant="outline" size="sm" className="justify-self-start lg:justify-self-end" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
                    Manage
                    <ChevronDown className={cn('ml-1.5 h-4 w-4 transition-transform', open && 'rotate-180')} />
                </Button>
            </div>

            {config.status === 'error' && config.lastError && (
                <p className="mt-3 break-words text-[0.9375rem] text-[var(--error)]">{config.lastError}</p>
            )}

            {issues.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2">
                    {issues.map((issue) => (
                        <li key={issue.id} className="max-w-full">
                            {issue.onClick ? (
                                <button type="button" title={issue.detail} onClick={issue.onClick} className={cn(PILL, 'hover:border-[var(--border-hover)] hover:bg-[var(--card-hover)]')}>
                                    <Dot tone={issue.tone} />
                                    <span className="truncate">{issue.label}</span>
                                </button>
                            ) : (
                                <span title={issue.detail} className={PILL}>
                                    <Dot tone={issue.tone} />
                                    <span className="truncate">{issue.label}</span>
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            )}

            {open && (
                <div id={panelId} className="mt-5 grid gap-6 rounded-3xl border border-[var(--border)] bg-[var(--background)] p-5 animate-fade-in">
                    {facts.length > 0 && (
                        <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[0.9375rem] text-[var(--muted-foreground)]">
                            {facts.map((fact) => <li key={fact.label} title={fact.detail}>{fact.label}</li>)}
                        </ul>
                    )}
                    <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
                        {groups.filter((group) => group.actions.length > 0).map((group) => (
                            <div key={group.name}>
                                <h4 className="font-mono text-sm text-[var(--muted-foreground)]">{group.name}</h4>
                                <ul className="mt-2 grid gap-0.5">
                                    {group.actions.map((action) => (
                                        <li key={action.label}>
                                            <button
                                                type="button"
                                                onClick={action.onClick}
                                                disabled={action.busy}
                                                className={cn(
                                                    '-mx-2.5 flex w-[calc(100%+1.25rem)] items-center gap-2 rounded-full px-2.5 py-1.5 text-left text-[0.9375rem] font-medium hover:bg-[var(--secondary)] disabled:opacity-60',
                                                    action.danger && 'text-[var(--error)]'
                                                )}
                                            >
                                                {action.label}
                                                {action.busy && <Loader2 className="h-4 w-4 animate-spin" />}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {children}
        </li>
    );
}

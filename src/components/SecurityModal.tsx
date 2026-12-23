'use client';

import { ShieldCheck } from 'lucide-react';
import { Status } from '@/components/kit';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { useStore } from '@/store';
import type { StorageConfig, SecurityReport } from '@/types';

interface SecurityModalProps {
    isOpen: boolean;
    onClose: () => void;
    storage: StorageConfig | null;
    projectId: string;
}

export function SecurityModal({ isOpen, onClose, storage, projectId }: SecurityModalProps) {
    const { remediateSecurityThreat } = useStore();

    if (!storage) return null;

    const report = storage.metadata?.securityReport as SecurityReport | undefined;
    const active = report?.activeThreats?.filter((threat) => threat.status === 'ACTIVE').length ?? 0;

    return (
        <ConfirmationModal
            isOpen={isOpen}
            onClose={onClose}
            title="Security"
            size="md"
            description={
                <div className="space-y-6">
                    <div>
                        <Status tone={active > 0 ? 'error' : report ? 'live' : 'idle'}>
                            {active > 0 ? `${active} ${active === 1 ? 'threat needs' : 'threats need'} a look` : report ? 'Nothing suspicious' : 'Not checked yet'}
                        </Status>
                        <p className="mt-2">Deployify reads the database logs for SQL injection, password guessing and access that should not happen.</p>
                    </div>

                    <div className="space-y-3">
                        <Label className="text-sm text-[var(--muted-foreground)] ml-1">Found in the logs</Label>
                        <div className="max-h-80 overflow-y-auto space-y-2 custom-scrollbar">
                            {!report?.activeThreats?.length ? (
                                <div className="py-12 text-center border border-dashed border-[var(--border)] rounded-2xl bg-[var(--muted)]/5">
                                    <ShieldCheck className="w-8 h-8 text-[var(--success)]/30 mx-auto mb-3" />
                                    <p className="text-sm text-[var(--muted-foreground)]">Nothing found</p>
                                </div>
                            ) : (
                                report.activeThreats.map((t) => (
                                    <div key={t.id} className={cn(
                                        "p-3 border rounded-xl bg-[var(--background)] space-y-3 group hover:border-[var(--primary)]/30 transition-all",
                                        t.status !== 'ACTIVE' && "opacity-60"
                                    )}>
                                        <div className="flex items-center justify-between">
                                            <div className="space-y-1">
                                                <div className="flex items-center gap-2">
                                                    <span className={cn(
                                                        "text-sm font-semibold px-1.5 py-0.5 rounded",
                                                        t.severity === 'CRITICAL' ? "bg-[var(--error)] text-[var(--error-foreground)]" :
                                                        t.severity === 'HIGH' ? "bg-[var(--error)]/10 text-[var(--error)]" :
                                                        "bg-[var(--warning)]/10 text-[var(--warning)]"
                                                    )}>
                                                        {t.severity}
                                                    </span>
                                                    <span className="text-sm font-semibold text-[var(--primary)]">{t.type.replace(/_/g, ' ')}</span>
                                                    {t.status !== 'ACTIVE' && (
                                                        <span className="text-sm font-semibold px-1.5 py-0.5 rounded bg-[var(--muted)]/30 text-[var(--muted-foreground)] border border-[var(--border)]">
                                                            {t.status}
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-sm text-[var(--muted-foreground)]">
                                                    From <span className="text-[var(--foreground)] font-mono">{t.sourceIp}</span>
                                                </p>
                                            </div>
                                            {t.status === 'ACTIVE' && (
                                                <div className="flex items-center gap-2">
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        onClick={() => remediateSecurityThreat(projectId, storage.id, t.id, 'BLOCK_IP')}
                                                        className="h-7 text-sm font-semibold border-[var(--error)]/30 text-[var(--error)] hover:bg-[var(--error)]/10"
                                                    >
                                                        Block the address
                                                    </Button>
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={() => remediateSecurityThreat(projectId, storage.id, t.id, 'DISMISS')}
                                                        className="h-7 text-sm font-semibold"
                                                    >
                                                        Dismiss
                                                    </Button>
                                                </div>
                                            )}
                                        </div>
                                        <div className="p-2 bg-[var(--muted)]/20 rounded font-mono text-sm font-semibold whitespace-pre-wrap break-all border border-[var(--border)]/50">
                                            {t.evidence}
                                        </div>
                                        <div className="flex items-center justify-between text-sm text-[var(--muted-foreground)]/60">
                                            <span>Seen {new Date(t.detectedAt).toLocaleString()}</span>
                                            <span>On {t.targetDatabase}</span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                    <div className="p-3 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-start gap-2">
                        <ShieldCheck className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
                        <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                            Blocking an address adds it to the firewall of this project. Nothing from there reaches your app any more.
                        </p>
                    </div>
                </div>
            }
            showConfirm={false}
            showCancel={false}
        />
    );
}

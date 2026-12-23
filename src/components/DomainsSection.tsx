'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, Trash2 } from 'lucide-react';
import { Dot, Panel, PanelTitle, type Tone } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useStore } from '@/store';

const STATE: Record<string, { tone: Tone; text: string }> = {
    active: { tone: 'live', text: 'Working' },
    pending: { tone: 'warn', text: 'Waiting for the DNS records' },
    error: { tone: 'error', text: 'Something is wrong with the DNS records' },
};

interface DomainsSectionProps {
    projectId: string;
    productionUrl?: string | null;
    onUpdate?: () => void;
}

interface DnsRecord {
    type: string;
    name: string;
    value: string;
}

export function DomainsSection({
    projectId,
    productionUrl,
    onUpdate,
}: DomainsSectionProps) {
    const {
        projectDomains: domains,
        isLoadingDomains: isLoading,
        fetchProjectDomains,
        addDomain,
        deleteDomain
    } = useStore();

    const [isAdding, setIsAdding] = useState(false);
    const [newDomain, setNewDomain] = useState('');
    const [dnsRecords, setDnsRecords] = useState<DnsRecord[]>([]);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [domainToDelete, setDomainToDelete] = useState<{ id: string, domain: string } | null>(null);
    const [copiedValue, setCopiedValue] = useState<string | null>(null);

    useEffect(() => {
        fetchProjectDomains(projectId);
    }, [projectId, fetchProjectDomains]);

    const copyToClipboard = async (value: string) => {
        await navigator.clipboard.writeText(value);
        setCopiedValue(value);
        setTimeout(() => setCopiedValue(null), 2000);
    };

    const handleAdd = async () => {
        if (!newDomain.trim()) {
            setError('Type a domain first');
            return;
        }

        setIsSubmitting(true);
        setError(null);

        try {
            const data = await addDomain(projectId, newDomain.trim());

            if (data) {
                setDnsRecords(data.dnsRecords || []);
                setNewDomain('');
                setIsAdding(false);
                setSuccess('Domain added. One step is left: the DNS records below.');
                if (onUpdate) onUpdate();
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not add the domain');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!domainToDelete) return;

        try {
            const success = await deleteDomain(projectId, domainToDelete.id);
            if (success) {
                setSuccess('Domain deleted');
                setTimeout(() => setSuccess(null), 3000);
                if (onUpdate) onUpdate();
            }
        } catch (err) {
            console.error('Failed to delete:', err);
        } finally {
            setDomainToDelete(null);
        }
    };

    const target = productionUrl?.replace('https://', '');
    const copyButton = (value: string) => (
        <Button variant="ghost" size="icon" className="h-9 w-9 text-[var(--muted-foreground)] hover:text-[var(--foreground)]" onClick={() => copyToClipboard(value)} aria-label={`Copy ${value}`} title="Copy">
            {copiedValue === value ? <Check className="h-4 w-4 text-[var(--success)]" /> : <Copy className="h-4 w-4" />}
        </Button>
    );

    return (
        <Panel id="domains">
            <PanelTitle
                sub="Your own address for this app, with HTTPS."
                action={!isAdding && <Button variant="secondary" size="sm" onClick={() => setIsAdding(true)} disabled={isLoading}>Add a domain</Button>}
            >
                Domains
            </PanelTitle>

            {error && <p role="alert" className="mt-5 text-[var(--error)]">{error}</p>}
            {success && <p role="status" className="mt-5 text-[var(--success)]">{success}</p>}

            {isAdding && (
                <form
                    className="mt-6 grid gap-5 rounded-[20px] border border-[var(--border)] bg-[var(--card)] p-5"
                    onSubmit={(e) => { e.preventDefault(); handleAdd(); }}
                >
                    <div className="grid gap-2">
                        <Label htmlFor="new-domain">Domain</Label>
                        <Input id="new-domain" type="text" value={newDomain} onChange={(e) => setNewDomain(e.target.value)} placeholder="app.example.com" autoCapitalize="none" spellCheck={false} />
                    </div>
                    <div className="flex justify-end gap-3">
                        <Button type="button" variant="ghost" onClick={() => { setIsAdding(false); setNewDomain(''); setError(null); }} disabled={isSubmitting}>Cancel</Button>
                        <Button type="submit" disabled={!newDomain.trim()} loading={isSubmitting}>Add domain</Button>
                    </div>
                </form>
            )}

            {dnsRecords.length > 0 && (
                <div className="mt-6 rounded-[20px] border border-[var(--warning)]/35 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h3 className="text-lg font-bold">Add these records where you bought the domain</h3>
                        <Button variant="ghost" size="sm" onClick={() => setDnsRecords([])}>Hide</Button>
                    </div>
                    <div className="mt-3 overflow-x-auto">
                        <table className="data-table">
                            <thead><tr><th>Type</th><th>Name</th><th>Value</th></tr></thead>
                            <tbody>
                                {dnsRecords.map((record, index) => (
                                    <tr key={index}>
                                        <td className="font-mono !text-[var(--foreground)]">{record.type}</td>
                                        <td className="font-mono">{record.name}</td>
                                        <td>
                                            <span className="flex items-center gap-2">
                                                <code className="max-w-[280px] truncate font-mono !text-[var(--foreground)]" title={record.value}>{record.value}</code>
                                                {copyButton(record.value)}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    <p className="mt-3 text-sm text-[var(--muted-foreground)]">DNS changes can take up to 48 hours. HTTPS is set up by itself after that.</p>
                </div>
            )}

            {isLoading ? (
                <div className="mt-6 grid gap-3" aria-label="Loading domains">
                    <Skeleton className="h-14 rounded-2xl" />
                    <Skeleton className="h-14 rounded-2xl" />
                </div>
            ) : (
                <ul className="mt-6 divide-y divide-[var(--border)]">
                    {productionUrl && (
                        <li className="flex items-center gap-4 py-3 first:pt-0">
                            <Dot tone="live" />
                            <span className="min-w-0 flex-1">
                                <a href={productionUrl} target="_blank" rel="noopener noreferrer" className="block truncate font-semibold hover:underline">{target}</a>
                                <span className="block text-sm text-[var(--muted-foreground)]">Comes with the project</span>
                            </span>
                            {copyButton(productionUrl)}
                        </li>
                    )}
                    {domains.map((domain) => {
                        const state = STATE[domain.status] || { tone: 'idle' as const, text: domain.status };
                        return (
                            <li key={domain.id} className="flex items-center gap-4 py-3">
                                <Dot tone={state.tone} pulse={domain.status === 'pending'} />
                                <span className="min-w-0 flex-1">
                                    <a href={`https://${domain.domain}`} target="_blank" rel="noopener noreferrer" className="block truncate font-semibold hover:underline">{domain.domain}</a>
                                    <span className="block text-sm text-[var(--muted-foreground)]">{state.text}</span>
                                </span>
                                {domain.status === 'pending' && <Button variant="ghost" size="sm" onClick={() => fetchProjectDomains(projectId)}>Check again</Button>}
                                <Button variant="ghost" size="icon" onClick={() => setDomainToDelete({ id: domain.id, domain: domain.domain })} aria-label={`Delete ${domain.domain}`} title="Delete" className="text-[var(--muted-foreground)] hover:text-[var(--error)]">
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </li>
                        );
                    })}
                    {!productionUrl && domains.length === 0 && <li className="text-[var(--muted-foreground)]">No domains yet. The project gets its own link with the first deploy.</li>}
                </ul>
            )}

            {target && (
                <details className="group mt-6 border-t border-[var(--border)] pt-5">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold [&::-webkit-details-marker]:hidden">
                        Use Cloudflare instead
                        <ChevronDown className="h-4 w-4 text-[var(--muted-foreground)] transition-transform group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <div className="mt-4 grid gap-4 text-[var(--muted-foreground)]">
                        <p>This puts Cloudflare&apos;s cache in front of your app. The domain does not need to be added here.</p>
                        <ol className="grid list-decimal gap-2.5 pl-5">
                            <li>Add your domain to <a href="https://cloudflare.com" target="_blank" rel="noopener noreferrer" className="text-[var(--foreground)] underline">Cloudflare</a> and move its nameservers there.</li>
                            <li>
                                Add a <span className="font-mono text-[var(--foreground)]">CNAME</span> record that points to{' '}
                                <span className="inline-flex max-w-full items-center gap-1 align-middle"><code className="truncate font-mono text-[var(--foreground)]">{target}</code>{copyButton(target)}</span>
                            </li>
                            <li>Set SSL/TLS to Full (strict).</li>
                            <li>Turn on the proxy for that record.</li>
                        </ol>
                    </div>
                </details>
            )}

            <ConfirmationModal
                isOpen={!!domainToDelete}
                onClose={() => setDomainToDelete(null)}
                onConfirm={handleDelete}
                title="Delete this domain?"
                description={<><strong className="text-[var(--foreground)]">{domainToDelete?.domain}</strong> will stop opening this app.</>}
                confirmText="Delete"
                variant="destructive"
            />
        </Panel>
    );
}

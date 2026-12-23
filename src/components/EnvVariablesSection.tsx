'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Lock, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Panel, PanelTitle } from '@/components/kit';
import { SettingsToggle } from '@/components/SettingsToggle';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { MAX_ENV_DESCRIPTION_LENGTH } from '@/lib/env-variables';
import { useStore } from '@/store';
import type { EnvVariable, EnvVariableTarget, StorageType } from '@/types';

const SCOPE = { both: 'Everywhere', production: 'Production', preview: 'Previews' };
const TARGET = { both: '', build: 'while building', runtime: 'while running' };
const rowButton = 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]';

interface EnvVariablesSectionProps {
    projectId: string;
    onUpdate?: () => void;
}

export function EnvVariablesSection({ projectId, onUpdate }: EnvVariablesSectionProps) {
    const {
        projectEnvVariables: envVariables,
        isLoadingEnv: isLoading,
        fetchProjectEnvVariables,
        addEnvVariable,
        updateEnvVariable,
        deleteEnvVariable,
        revealEnvVariable
    } = useStore();

    const [isAdding, setIsAdding] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [newKey, setNewKey] = useState('');
    const [newValue, setNewValue] = useState('');
    const [newIsSecret, setNewIsSecret] = useState(false);
    const [newTarget, setNewTarget] = useState<EnvVariableTarget>('both');
    const [newEnvironment, setNewEnvironment] = useState<'production' | 'preview' | 'both'>('both');
    const [newGroup, setNewGroup] = useState('General');
    const [newDescription, setNewDescription] = useState('');
    // An edit of a secret starts with the value field blank, because the client only
    // ever holds a mask. Tracking whether the field was touched lets us omit `value`
    // from the payload entirely, which tells the API to keep the stored ciphertext.
    const [valueTouched, setValueTouched] = useState(false);

    const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());
    const [revealedValues, setRevealedValues] = useState<Record<string, string>>({});
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [envToDelete, setEnvToDelete] = useState<{ id: string, key: string } | null>(null);
    const [suggestion, setSuggestion] = useState<{ key: string, value: string, type: string } | null>(null);

    useEffect(() => {
        fetchProjectEnvVariables(projectId);
    }, [projectId, fetchProjectEnvVariables]);

    const toggleReveal = async (env: typeof envVariables[0]) => {
        const newRevealed = new Set(revealedIds);
        if (newRevealed.has(env.id)) {
            newRevealed.delete(env.id);
            setRevealedIds(newRevealed);
            return;
        }

        // If secret and we don't have the value (or it's masked), fetch it
        if (env.isSecret && !revealedValues[env.id]) {
            const value = await revealEnvVariable(projectId, env.id);
            if (value) {
                setRevealedValues(prev => ({ ...prev, [env.id]: value }));
            }
        }

        newRevealed.add(env.id);
        setRevealedIds(newRevealed);
    };

    const copyValue = async (env: EnvVariable) => {
        // The list only holds a mask for a secret, so the real value is fetched before it is copied.
        const value = env.isSecret ? revealedValues[env.id] || await revealEnvVariable(projectId, env.id) : env.value;
        if (value == null) return;
        try {
            await navigator.clipboard.writeText(value);
            setCopiedId(env.id);
            setTimeout(() => setCopiedId(null), 2000);
        } catch {
            toast.error('Could not copy the value');
        }
    };

    const isFormOpen = isAdding || editingId !== null;

    const resetForm = () => {
        setNewKey('');
        setNewValue('');
        setNewIsSecret(false);
        setNewTarget('both');
        setNewEnvironment('both');
        setNewDescription('');
        setValueTouched(false);
        setSuggestion(null);
        setError(null);
    };

    const openAddForm = () => {
        resetForm();
        setEditingId(null);
        setIsAdding(true);
    };

    const openEditForm = (env: EnvVariable) => {
        setIsAdding(false);
        setEditingId(env.id);
        setNewKey(env.key);
        // A secret's plaintext is only in hand if it was revealed; otherwise the field
        // starts empty and a blank save keeps the stored value untouched.
        setNewValue(env.isSecret ? (revealedValues[env.id] || '') : env.value);
        setNewIsSecret(env.isSecret);
        setNewTarget(env.target);
        setNewEnvironment(env.environment || 'both');
        setNewGroup(env.group || 'General');
        setNewDescription(env.description || '');
        setValueTouched(false);
        setSuggestion(null);
        setError(null);
    };

    const closeForm = () => {
        resetForm();
        setIsAdding(false);
        setEditingId(null);
    };

    const handleUpdate = async () => {
        if (!editingId) return;

        const key = newKey.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
        if (!key) {
            setError('Give the variable a name');
            return;
        }

        // Clearing the field is rejected rather than ignored. An empty value would
        // otherwise look like "keep the current one", which is a silent no-op the
        // user has no way to tell apart from a successful change.
        if (valueTouched && newValue === '') {
            setError('Value cannot be empty. Leave the field untouched to keep the current value.');
            return;
        }

        setError(null);
        setIsSubmitting(true);

        try {
            const updates: Partial<EnvVariable> = {
                key,
                isSecret: newIsSecret,
                target: newTarget,
                environment: newEnvironment,
                group: newGroup || 'General',
                // Always sent: '' is how the API is told to clear an existing note.
                description: newDescription.trim(),
            };

            // Omitted unless the user actually typed a value, so an untouched secret
            // keeps its stored ciphertext instead of being overwritten with a blank.
            if (valueTouched) {
                updates.value = newValue;
            }

            const success = await updateEnvVariable(projectId, editingId, updates);

            if (success) {
                // The stored value may have changed, so the cached plaintext is stale.
                setRevealedValues(prev => {
                    const next = { ...prev };
                    delete next[editingId];
                    return next;
                });
                setRevealedIds(prev => {
                    const next = new Set(prev);
                    next.delete(editingId);
                    return next;
                });
                closeForm();
                if (onUpdate) onUpdate();
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'An error occurred');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleAdd = async () => {
        if (!newKey.trim()) {
            setError('Give the variable a name');
            return;
        }

        // Check for connection string patterns to suggest connector model
        const connPatterns = [
            { pattern: /^(postgres(ql)?:\/\/|supabase:\/\/)/i, type: 'cloud-sql-postgres' },
            { pattern: /^mysql:\/\//i, type: 'cloud-sql-mysql' },
            { pattern: /^mongodb(\+srv)?:\/\//i, type: 'mongodb-atlas' },
            { pattern: /^redis:\/\//i, type: 'memorystore-redis' }
        ];

        const match = connPatterns.find(p => p.pattern.test(newValue));
        if (match && !suggestion) {
            setSuggestion({ key: newKey, value: newValue, type: match.type });
            return;
        }

        setError(null);
        setIsSubmitting(true);

        try {
            const success = await addEnvVariable(projectId, {
                key: newKey.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
                value: newValue,
                isSecret: newIsSecret,
                target: newTarget,
                environment: newEnvironment,
                group: newGroup || 'General',
                description: newDescription.trim(),
            });

            if (success) {
                // Reset form
                setNewKey('');
                setNewValue('');
                setNewIsSecret(false);
                setNewDescription('');
                setValueTouched(false);
                setSuggestion(null);
                setIsAdding(false);
                // Keep the group selection for convenience
                if (onUpdate) onUpdate();
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'An error occurred');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleSubmit = () => (editingId ? handleUpdate() : handleAdd());

    const handleDelete = async () => {
        if (!envToDelete) return;

        try {
            const success = await deleteEnvVariable(projectId, envToDelete.id);
            if (success && onUpdate) {
                onUpdate();
            }
        } catch (err) {
            console.error('Failed to delete:', err);
        } finally {
            setEnvToDelete(null);
        }
    };

    // Extract unique groups
    const uniqueGroups = Array.from(new Set(envVariables.map(e => e.group || 'General'))).sort();

    const handleAddAsConnector = async () => {
        if (!suggestion) return;

        setIsSubmitting(true);
        const { addStorageConfig } = useStore.getState();

        try {
            const success = await addStorageConfig(projectId, {
                name: suggestion.key.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, l => l.toUpperCase()),
                type: suggestion.type as StorageType,
                envKey: suggestion.key,
                environment: newEnvironment
            }, suggestion.value);

            if (success) {
                setNewKey('');
                setNewValue('');
                setIsAdding(false);
                setSuggestion(null);
                if (onUpdate) onUpdate();
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    // Group variables
    const groupedVars = uniqueGroups.reduce((acc, group) => {
        acc[group] = envVariables.filter(e => (e.group || 'General') === group);
        return acc;
    }, {} as Record<string, typeof envVariables>);

    return (
        <Panel id="variables">
            <PanelTitle
                sub="A change applies from the next deploy."
                action={!isFormOpen && <Button variant="secondary" size="sm" onClick={openAddForm}>Add a variable</Button>}
            >
                Environment variables
            </PanelTitle>

            {error && <p role="alert" className="mt-5 text-[var(--error)]">{error}</p>}

            {suggestion && (
                <div className="mt-6 grid gap-4 rounded-[20px] border border-[var(--primary)]/40 bg-[var(--card)] p-5">
                    <div>
                        <h3 className="text-lg font-bold">This looks like a database address</h3>
                        <p className="mt-1 text-[var(--muted-foreground)]">Connect it as a database and Deployify keeps the password in Secret Manager and checks that it answers. Or keep it as a plain variable.</p>
                    </div>
                    <div className="flex flex-wrap gap-3">
                        <Button size="sm" onClick={handleAddAsConnector} disabled={isSubmitting}>Connect as a database</Button>
                        <Button size="sm" variant="secondary" onClick={handleAdd} disabled={isSubmitting}>Keep as a variable</Button>
                    </div>
                </div>
            )}

            {isFormOpen && (
                <form
                    className="mt-6 grid gap-5 rounded-[20px] border border-[var(--border)] bg-[var(--card)] p-5"
                    onSubmit={(e) => { e.preventDefault(); handleSubmit(); }}
                    autoComplete="off"
                >
                    <div className="grid gap-5 sm:grid-cols-2">
                        <div className="grid content-start gap-2">
                            <Label htmlFor="env-key">Name</Label>
                            <Input
                                id="env-key"
                                type="text"
                                value={newKey}
                                onChange={(e) => setNewKey(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))}
                                placeholder="API_KEY"
                                className="font-mono"
                            />
                        </div>
                        <div className="grid content-start gap-2">
                            <Label htmlFor="env-value">Value</Label>
                            <Input
                                id="env-value"
                                type={newIsSecret ? 'password' : 'text'}
                                autoComplete="off"
                                value={newValue}
                                onChange={(e) => {
                                    setValueTouched(true);
                                    setNewValue(e.target.value);
                                }}
                                placeholder={editingId ? 'Leave empty to keep the value' : ''}
                                className="font-mono"
                            />
                        </div>
                        <div className="grid content-start gap-2">
                            <Label htmlFor="env-note">Note, if you want one</Label>
                            <Input id="env-note" type="text" value={newDescription} maxLength={MAX_ENV_DESCRIPTION_LENGTH} onChange={(e) => setNewDescription(e.target.value)} placeholder="What it is for" />
                        </div>
                        <div className="grid content-start gap-2">
                            <Label htmlFor="env-group">Group</Label>
                            <Input id="env-group" type="text" list="existing-groups" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="General" />
                            <datalist id="existing-groups">
                                {Array.from(new Set([...uniqueGroups, 'General', 'Database', 'Auth', 'API'])).map((group) => <option key={group} value={group} />)}
                            </datalist>
                        </div>
                    </div>

                    <SettingsToggle id="is-secret" title="Secret" description="Stored encrypted and hidden in this list." checked={newIsSecret} onCheckedChange={setNewIsSecret} />

                    <div className="grid gap-5 sm:grid-cols-2">
                        <div className="grid content-start gap-2">
                            <Label htmlFor="env-target">Available</Label>
                            <NativeSelect id="env-target" value={newTarget} onChange={(e) => setNewTarget(e.target.value as EnvVariableTarget)}>
                                <option value="both">While building and running</option>
                                <option value="build">Only while building</option>
                                <option value="runtime">Only while running</option>
                            </NativeSelect>
                        </div>
                        <div className="grid content-start gap-2">
                            <Label htmlFor="env-scope">Used in</Label>
                            <NativeSelect id="env-scope" value={newEnvironment} onChange={(e) => setNewEnvironment(e.target.value as 'production' | 'preview' | 'both')}>
                                <option value="both">Production and previews</option>
                                <option value="production">Production</option>
                                <option value="preview">Previews</option>
                            </NativeSelect>
                        </div>
                    </div>

                    <div className="flex justify-end gap-3">
                        <Button type="button" variant="ghost" onClick={closeForm} disabled={isSubmitting}>Cancel</Button>
                        <Button type="submit" loading={isSubmitting}>{editingId ? 'Save' : 'Add variable'}</Button>
                    </div>
                </form>
            )}

            {isLoading ? (
                <div className="mt-6 grid gap-3" aria-label="Loading variables">
                    <Skeleton className="h-12 rounded-2xl" />
                    <Skeleton className="h-12 rounded-2xl" />
                    <Skeleton className="h-12 rounded-2xl" />
                </div>
            ) : envVariables.length === 0 ? (
                !isFormOpen && <p className="mt-6 text-[var(--muted-foreground)]">No variables yet. Add keys such as API_KEY here instead of putting them in the code.</p>
            ) : (
                <div className="mt-6 grid gap-7">
                    {uniqueGroups.map((group) => (
                        <div key={group}>
                            {uniqueGroups.length > 1 && <h3 className="mb-1 font-mono text-sm text-[var(--muted-foreground)]">{group}</h3>}
                            <ul className="divide-y divide-[var(--border)]">
                                {groupedVars[group].map((env) => {
                                    const shown = revealedIds.has(env.id);
                                    return (
                                        <li key={env.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_auto]">
                                            <div className="min-w-0">
                                                <p className="flex items-center gap-2 font-mono font-semibold">
                                                    <span className="truncate" title={env.key}>{env.key}</span>
                                                    {env.isSecret && <Lock className="h-3.5 w-3.5 shrink-0 text-[var(--muted-foreground)]" aria-label="Secret" />}
                                                </p>
                                                <p className="truncate text-sm text-[var(--muted-foreground)]" title={env.description}>
                                                    {[SCOPE[env.environment || 'both'], TARGET[env.target], env.description].filter(Boolean).join(' · ')}
                                                </p>
                                            </div>
                                            <p className="col-start-1 min-w-0 truncate font-mono text-sm text-[var(--muted-foreground)] md:col-start-2">
                                                {shown
                                                    ? <span className="text-[var(--foreground)]">{env.isSecret ? (revealedValues[env.id] || 'Could not be read') : env.value}</span>
                                                    : '••••••••••••'}
                                            </p>
                                            <div className="col-start-2 row-span-2 row-start-1 flex md:col-start-3 md:row-span-1">
                                                <Button variant="ghost" size="icon" className={rowButton} onClick={() => toggleReveal(env)} aria-label={`${shown ? 'Hide' : 'Show'} ${env.key}`} title={shown ? 'Hide' : 'Show'}>
                                                    {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                                </Button>
                                                <Button variant="ghost" size="icon" className={rowButton} onClick={() => copyValue(env)} aria-label={`Copy ${env.key}`} title="Copy the value">
                                                    {copiedId === env.id ? <Check className="h-4 w-4 text-[var(--success)]" /> : <Copy className="h-4 w-4" />}
                                                </Button>
                                                <Button variant="ghost" size="icon" className={rowButton} onClick={() => openEditForm(env)} aria-label={`Edit ${env.key}`} title="Edit">
                                                    <Pencil className="h-4 w-4" />
                                                </Button>
                                                <Button variant="ghost" size="icon" className="text-[var(--muted-foreground)] hover:text-[var(--error)]" onClick={() => setEnvToDelete({ id: env.id, key: env.key })} aria-label={`Delete ${env.key}`} title="Delete">
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ))}
                </div>
            )}

            <ConfirmationModal
                isOpen={!!envToDelete}
                onClose={() => setEnvToDelete(null)}
                onConfirm={handleDelete}
                title="Delete this variable?"
                description={<><strong className="font-mono text-[var(--foreground)]">{envToDelete?.key}</strong> will be missing from the next deploy. This cannot be undone.</>}
                confirmText="Delete"
                variant="destructive"
            />
        </Panel>
    );
}

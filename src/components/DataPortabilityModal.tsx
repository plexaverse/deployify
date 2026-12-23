'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { AlertCircle, Database } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { SegmentedControl } from '@/components/ui/segmented-control';
import type { StorageConfig } from '@/types';

interface DataPortabilityModalProps {
    isOpen: boolean;
    onClose: () => void;
    storage: StorageConfig | null;
    projectId: string;
}

export function DataPortabilityModal({ isOpen, onClose, storage, projectId }: DataPortabilityModalProps) {
    const [mode, setMode] = useState<'import' | 'export'>('export');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [storageUri, setStorageUri] = useState('');
    const [database, setDatabase] = useState(storage?.metadata?.defaultDb as string || '');
    const [importUser, setImportUser] = useState(storage?.type.includes('postgres') ? 'postgres' : 'root');
    const [exportDatabases, setExportDatabases] = useState<string>(storage?.metadata?.defaultDb as string || '');
    const [collections, setCollections] = useState<string>('');

    const handleAction = async () => {
        if (!storageUri || !storageUri.startsWith('gs://')) {
            toast.error('Please enter a valid GCS URI (gs://bucket/path)');
            return;
        }

        setIsSubmitting(true);
        try {
            const endpoint = mode === 'import' ? 'import' : 'export';
            const body = mode === 'import'
                ? {
                    storageUri,
                    database: storage?.type === 'firestore' ? undefined : database,
                    importUser: storage?.type === 'firestore' ? undefined : importUser,
                    collections: storage?.type === 'firestore' ? collections.split(',').map(c => c.trim()).filter(Boolean) : undefined
                  }
                : {
                    storageUri,
                    databases: storage?.type === 'firestore' ? undefined : exportDatabases.split(',').map(d => d.trim()).filter(Boolean),
                    collections: storage?.type === 'firestore' ? collections.split(',').map(c => c.trim()).filter(Boolean) : undefined
                  };

            const response = await fetch(`/api/projects/${projectId}/storage/${storage?.id}/${endpoint}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });

            const data = await response.json();
            if (data.success) {
                toast.success(`${mode === 'import' ? 'Import' : 'Export'} operation started successfully`);
                onClose();
            } else {
                toast.error(data.error || `Failed to start ${mode} operation`);
            }
        } catch (error) {
            console.error(`Storage ${mode} error:`, error);
            toast.error(`An error occurred while starting the ${mode} operation`);
        } finally {
            setIsSubmitting(false);
        }
    };

    if (!storage) return null;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            busy={isSubmitting}
            size="md"
            title="Import and export"
            lead={mode === 'export' ? `Copy the data in ${storage.name} to Cloud Storage.` : `Load a file from Cloud Storage into ${storage.name}.`}
            footer={
                <>
                    <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
                    <Button onClick={handleAction} loading={isSubmitting} disabled={!storageUri}>{mode === 'export' ? 'Start the export' : 'Start the import'}</Button>
                </>
            }
        >
            <SegmentedControl
                className="mb-6"
                options={[{ value: 'export', label: 'Export' }, { value: 'import', label: 'Import' }]}
                value={mode}
                onChange={(value) => setMode(value as 'import' | 'export')}
            />
                        <div className="space-y-6">
                            <div className="space-y-2">
                                <Label >
                                    {storage.type === 'firestore' ? 'Folder in Cloud Storage' : 'File in Cloud Storage'}
                                </Label>
                                <Input
                                    value={storageUri}
                                    onChange={(e) => setStorageUri(e.target.value)}
                                    placeholder={storage.type === 'firestore' ? "gs://bucket-name/prefix" : storage.type === 'memorystore-redis' ? "gs://bucket-name/path/to/dump.rdb" : "gs://bucket-name/path/to/dump.sql"}
                                    className="font-mono text-sm"
                                />
                                <p className="text-sm text-[var(--muted-foreground)] flex items-center gap-1.5">
                                    <AlertCircle className="w-3.5 h-3.5" />
                                    The address starts with <code className="text-[var(--primary)]">gs://</code>
                                </p>
                            </div>

                            {storage.type === 'firestore' ? (
                                <div className="space-y-2">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Collections, separated by commas</Label>
                                    <Input
                                        value={collections}
                                        onChange={(e) => setCollections(e.target.value)}
                                        placeholder="users, posts"
                                        className="font-mono text-sm font-semibold"
                                    />
                                    <p className="text-sm text-[var(--muted-foreground)]/60">
                                        Leave empty for all of them.
                                    </p>
                                </div>
                            ) : (
                                mode === 'import' ? (
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <Label className="text-sm text-[var(--muted-foreground)]">Database</Label>
                                            <Input
                                                value={database}
                                                onChange={(e) => setDatabase(e.target.value)}
                                                placeholder="postgres"
                                                className="font-mono text-sm font-semibold"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-sm text-[var(--muted-foreground)]">Database user</Label>
                                            <Input
                                                value={importUser}
                                                onChange={(e) => setImportUser(e.target.value)}
                                                placeholder={storage.type.includes('postgres') ? 'postgres' : 'root'}
                                                className="font-mono text-sm font-semibold"
                                            />
                                        </div>
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                        <Label className="text-sm text-[var(--muted-foreground)]">Databases, separated by commas</Label>
                                        <Input
                                            value={exportDatabases}
                                            onChange={(e) => setExportDatabases(e.target.value)}
                                            placeholder="shop, orders"
                                            className="font-mono text-sm font-semibold"
                                        />
                                        <p className="text-sm text-[var(--muted-foreground)]/60">
                                            Leave empty for all of them.
                                        </p>
                                    </div>
                                )
                            )}

                            {storage.type === 'memorystore-redis' && (
                                <div className="p-3 bg-[var(--warning)]/10 border border-[var(--warning)]/20 rounded-[20px] flex items-start gap-3">
                                    <AlertCircle className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                                    <p className="text-sm font-medium text-[var(--warning)] leading-relaxed">
                                        Redis {mode === 'import' ? 'import' : 'export'} takes the database offline while the file is processed.
                                    </p>
                                </div>
                            )}

                            <div className="p-4 bg-[var(--info-bg)] border border-[var(--info)]/20 rounded-[20px] flex items-start gap-3">
                                <Database className="w-4 h-4 text-[var(--info)] shrink-0 mt-0.5" />
                                <div className="space-y-1">
                                    <p className="text-sm font-semibold text-[var(--info)]">Give Google Cloud access first</p>
                                    <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                        The {storage.type === 'firestore' ? 'service account' : storage.type === 'memorystore-redis' ? 'Redis service agent' : 'Cloud SQL service account'} needs the <code className="text-[var(--primary)]">roles/storage.objectAdmin</code> role on the bucket.
                                    </p>
                                </div>
                            </div>
                        </div>
        </Modal>
    );
}

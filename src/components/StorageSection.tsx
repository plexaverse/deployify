'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { cn, getStorageEnvKey } from '@/lib/utils';
import { ago } from '@/lib/deployment-view';
import { cityOf } from '@/lib/regions';
import { storageHealthOf } from '@/lib/storage-state';
import { getRegionalEgressIps } from '@/lib/gcp/networks';
import {
    Database,
    Plus,
    Trash2,
    CheckCircle2,
    AlertCircle,
    Server,
    Loader2,
    Activity,
    Search,
    ShieldAlert,
    Network,
    RefreshCw,
    TrendingUp,
    Zap,
    History as HistoryIcon,
    Eye,
    ShieldCheck,
    Copy,
    ChevronDown,
    ChevronUp,
    AlertTriangle,
    ArrowRight,
    MonitorPlay,
    UserX,
} from 'lucide-react';
import { useStore } from '@/store';
import { ConnectivityHealthChart } from '@/components/ConnectivityHealthChart';
import { DataPortabilityModal } from '@/components/DataPortabilityModal';
import { IaCExportModal } from '@/components/IaCExportModal';
import { OptimizationModal } from '@/components/OptimizationModal';
import { ComplianceModal } from '@/components/ComplianceModal';
import { SecurityModal } from '@/components/SecurityModal';
import { RbacModal } from '@/components/RbacModal';
import { BarRow, Panel, PanelTitle } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Button as MovingBorderButton } from '@/components/ui/moving-border';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { EmptyState } from '@/components/EmptyState';
import { StorageRow, type StorageAction, type StorageFact, type StorageIssue } from '@/components/StorageRow';
import type { StorageType, StorageConfig, Backup, Migration, WorkloadShift, TelemetryData, TelemetryEvent, ConnectionLeakReport } from '@/types';
import type { DiagnosticResult } from '@/lib/gcp/storage-validator';

interface StorageSectionProps {
    projectId: string;
    projectRegion?: string | null;
    onUpdate?: () => void;
}

const STORAGE_TYPES = [
    { value: 'cloud-sql-postgres', label: 'Cloud SQL (Postgres)', category: 'GCP native' },
    { value: 'cloud-sql-mysql', label: 'Cloud SQL (MySQL)', category: 'GCP native' },
    { value: 'alloydb', label: 'AlloyDB (Postgres)', category: 'GCP native' },
    { value: 'cloud-spanner', label: 'Cloud Spanner', category: 'GCP native' },
    { value: 'firestore', label: 'Firestore', category: 'GCP native' },
    { value: 'memorystore-redis', label: 'Memorystore (Redis)', category: 'GCP native' },
    { value: 'supabase', label: 'Supabase', category: 'External' },
    { value: 'mongodb-atlas', label: 'MongoDB Atlas', category: 'External' },
    { value: 'planetscale', label: 'PlanetScale', category: 'External' },
    { value: 'neon', label: 'Neon (Postgres)', category: 'External' },
    { value: 'bigquery', label: 'BigQuery', category: 'GCP native' },
    { value: 'generic', label: 'Generic database', category: 'Other' },
] as const;

/** Security findings the platform can put right by itself. */
const FIXABLE_RISKS = ['unencrypted_connection', 'deletion_protection_disabled', 'unmanaged_firewall', 'overprivileged_service_account', 'broad_secret_access'];

/** Typed-confirmation phrase for the irreversible bulk purge (defect product-ux-6). */
const PURGE_CONFIRM_PHRASE = 'PURGE';

export function StorageSection({ projectId, projectRegion, onUpdate }: StorageSectionProps) {
    const {
        projectStorageConfigs: storageConfigs,
        isLoadingStorage: isLoading,
        activeMigrations,
        fetchProjectStorage,
        addStorageConfig,
        updateStorageConfig,
        deleteStorageConfig,
        validateStorageConnection,
        syncStorageStatus,
        diagnoseStorageConnection,
        rotateStorageCredentials,
        cloneStorageConfig,
        runProjectMigration,
        runProjectRollback,
        clearMigrationStatus,
        healConnectionPool,

        updateStorageAlerts,
        remediateStorageRisk,
        addReadReplica,
        promoteReadReplica,
        deleteReadReplica,
        projectStorageHealth: storageHealth,
        fetchStorageHealthHistory
    } = useStore();

    const [isAdding, setIsAdding] = useState(false);
    const [name, setName] = useState('');
    const [type, setType] = useState<StorageType>('cloud-sql-postgres');
    const [connectionString, setConnectionString] = useState('');
    const [envKey, setEnvKey] = useState('');
    const [environment, setEnvironment] = useState<'production' | 'preview' | 'both'>('both');
    const [provision, setProvision] = useState(false);
    const [autoSync, setAutoSync] = useState(false);
    const [supabaseId, setSupabaseId] = useState('');
    const [mongodbGroupId, setMongodbGroupId] = useState('');
    const [mongodbClusterName, setMongodbClusterName] = useState('');
    const [planetscaleOrg, setPlanetscaleOrg] = useState('');
    const [planetscaleDb, setPlanetscaleDb] = useState('');
    const [neonProjectId, setNeonProjectId] = useState('');
    const [providerApiKey, setProviderApiKey] = useState('');
    const [secretOnly, setSecretOnly] = useState(false);
    const [region, setRegion] = useState('');
    const [providerProjectId, setProviderProjectId] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [allProjects, setAllProjects] = useState<import('@/types').Project[]>([]);
    const [selectedImportProjectId, setSelectedImportProjectId] = useState('');
    const [importableConnectors, setImportableConnectors] = useState<StorageConfig[]>([]);
    const [storageToDelete, setStorageToDelete] = useState<StorageConfig | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [deleteResource, setDeleteResource] = useState(false);
    const [validatingId, setValidatingId] = useState<string | null>(null);
    const [syncingId, setSyncingId] = useState<string | null>(null);
    const [isRotating, setIsRotating] = useState<string | null>(null);
    const [isScaling, setIsScaling] = useState<StorageConfig | null>(null);
    const [scaleTier, setScaleTier] = useState('');
    const [scaleSizeGb, setScaleSizeGb] = useState(1);
    const [metrics, setMetrics] = useState<Record<string, { cpuUtilization: number, memoryUtilization: number, diskUtilization?: number, connectionSaturation?: number, poolingRecommendation?: string }>>({});
    const [rotateConnectionString, setRotateConnectionString] = useState('');
    const [isManagingBackups, setIsManagingBackups] = useState<StorageConfig | null>(null);
    const [backups, setBackups] = useState<Backup[]>([]);
    const [isLoadingBackups, setIsLoadingBackups] = useState(false);
    const [backupDescription, setBackupDescription] = useState('');
    const [pitrTimestamp, setPitrTimestamp] = useState('');
    const [backupRetentionDays, setBackupRetentionDays] = useState(7);
    const [transactionLogRetentionDays, setTransactionLogRetentionDays] = useState(7);
    const [isManagingMigrations, setIsManagingMigrations] = useState<StorageConfig | null>(null);
    const [migrations, setMigrations] = useState<Migration[]>([]);
    const [isLoadingMigrations, setIsLoadingMigrations] = useState(false);
    const [migrationCommand, setMigrationCommand] = useState('prisma migrate deploy');
    const [rollbackCommand, setRollbackCommand] = useState('prisma migrate resolve --rolled-back');
    const [previewMigration, setPreviewMigration] = useState<{ name: string; content: string; provider?: string } | null>(null);
    const [isFetchingPreview, setIsFetchingPreview] = useState<string | null>(null);
    const [isMigratingRegion, setIsMigratingRegion] = useState<StorageConfig | null>(null);

    const [isManagingAlerts, setIsManagingAlerts] = useState<StorageConfig | null>(null);
    const [isManagingAutoPilot, setIsManagingAutoPilot] = useState<StorageConfig | null>(null);
    const [isManagingOptimization, setIsManagingOptimization] = useState<StorageConfig | null>(null);
    const [isManagingGuardrails, setIsManagingGuardrails] = useState<StorageConfig | null>(null);
    const [guardrailQueries, setGuardrailQueries] = useState<import('@/lib/gcp/monitoring').LongRunningQuery[]>([]);
    const [isLoadingGuardrails, setIsLoadingGuardrails] = useState(false);
    const [isManagingSessions, setIsManagingSessions] = useState<StorageConfig | null>(null);
    const [sessions, setSessions] = useState<import('@/lib/gcp/cloudsql').DatabaseSession[]>([]);
    const [isLoadingSessions, setIsLoadingSessions] = useState(false);
    const [isManagingLogs, setIsManagingLogs] = useState<StorageConfig | null>(null);
    const [isManagingBenchmark, setIsManagingBenchmark] = useState<StorageConfig | null>(null);
    const [benchmarkingId, setBenchmarkingId] = useState<string | null>(null);
    const [isManagingRegression, setIsManagingRegression] = useState<StorageConfig | null>(null);
    const [regressionReport, setRegressionReport] = useState<import('@/lib/gcp/monitoring').PerformanceRegressionReport | null>(null);
    const [isLoadingRegression, setIsLoadingRegression] = useState(false);
    const [logs, setLogs] = useState<import('@/lib/gcp/monitoring').LogEntry[]>([]);
    const [isLoadingLogs, setIsLoadingLogs] = useState(false);
    const [isManagingTelemetry, setIsManagingTelemetry] = useState<StorageConfig | null>(null);
    const [telemetryData, setTelemetryData] = useState<TelemetryData | TelemetryEvent[] | null>(null);
    const [isLoadingTelemetry, setIsLoadingTelemetry] = useState(false);
    const [isManagingSharing, setIsManagingSharing] = useState<StorageConfig | null>(null);
    const [isManagingLeaks, setIsManagingLeaks] = useState<StorageConfig | null>(null);
    const [logSeverity, setLogSeverity] = useState('');
    const [logSearch, setLogSearch] = useState('');
    const [isManagingPortability, setIsManagingPortability] = useState<StorageConfig | null>(null);
    const [isManagingCompliance, setIsManagingCompliance] = useState<StorageConfig | null>(null);
    const [isManagingSecurity, setIsManagingSecurity] = useState<StorageConfig | null>(null);
    const [isManagingRbac, setIsManagingRbac] = useState<StorageConfig | null>(null);
    const [isManagingIaC, setIsManagingIaC] = useState<StorageConfig | null>(null);
    const [isManagingReplicas, setIsManagingReplicas] = useState<StorageConfig | null>(null);
    const [isManagingFailover, setIsManagingFailover] = useState<StorageConfig | null>(null);
    const [replicaWeights, setReplicaWeights] = useState<Record<string, number>>({});
    const [failoverEnabled, setFailoverEnabled] = useState(false);
    const [failoverThreshold, setFailoverThreshold] = useState(3);
    const [autoPromote, setAutoPromote] = useState(false);
    const [replicaRegion, setReplicaRegion] = useState('');
    const [replicaTier, setReplicaTier] = useState('db-f1-micro');
    const [isShowingGuide, setIsShowingGuide] = useState<StorageConfig | null>(null);
    const [isTroubleshooting, setIsTroubleshooting] = useState<StorageConfig | null>(null);
    const [isDiagnosing, setIsDiagnosing] = useState(false);
    const [diagnosticResult, setDiagnosticResult] = useState<DiagnosticResult | null>(null);
    const [egressIps, setEgressIps] = useState<{ region: string; ips: string[]; isFallback?: boolean } | null>(null);
    const [highAvailability, setHighAvailability] = useState(false);
    const [spannerNodes, setSpannerNodes] = useState(1);
    const [spannerUnits, setSpannerUnits] = useState(100);
    const [useProcessingUnits, setUseProcessingUnits] = useState(true);
    const [pitrEnabled, setPitrEnabled] = useState(false);
    const [deletionProtection, setDeletionProtection] = useState(false);
    const [sslRequired, setSslRequired] = useState(false);
    const [organizationId, setOrganizationId] = useState('');
    const [dbPassword, setDbPassword] = useState('');
    const [discoveredResources, setDiscoveredResources] = useState<import('@/lib/gcp/discovery').DiscoveredResource[]>([]);
    const [isDiscovering, setIsDiscovering] = useState(false);
    const [isReclaiming, setIsReclaiming] = useState<string | null>(null);
    const [purgeCandidates, setPurgeCandidates] = useState<import('@/lib/gcp/discovery').DiscoveredResource[]>([]);
    const [purgeConfirmText, setPurgeConfirmText] = useState('');
    const [alertCpu, setAlertCpu] = useState(80);
    const [alertMemory, setAlertMemory] = useState(80);
    const [alertDisk, setAlertDisk] = useState(80);
    const [alertsEnabled, setAlertsEnabled] = useState(false);
    const [alertEmailEnabled, setAlertEmailEnabled] = useState(false);
    const [autoPilotEnabled, setAutoPilotEnabled] = useState(false);
    const [autoPilotMinTier, setAutoPilotMinTier] = useState('');
    const [autoPilotMaxTier, setAutoPilotMaxTier] = useState('');
    const [autoPilotTargetCpu, setAutoPilotTargetCpu] = useState(70);
    const [autoPilotTargetMemory, setAutoPilotTargetMemory] = useState(70);
    const [autoMaintenanceEnabled, setAutoMaintenanceEnabled] = useState(false);
    const [autoMigrationEnabled, setAutoMigrationEnabled] = useState(false);
    const [autoMigrationCommand, setAutoMigrationCommand] = useState('prisma migrate deploy');
    const [customRollbackCommand, setCustomRollbackCommand] = useState('prisma migrate resolve --rolled-back');
    const [branchingEnabled, setBranchingEnabled] = useState(false);
    const [branchingTemplate, setBranchingTemplate] = useState('{base}_{identifier}');
    const [seedCommand, setSeedCommand] = useState('');
    const [isCloningId, setIsCloningId] = useState<string | null>(null);
    const [targetProjectId, setTargetProjectId] = useState('');
    const [cloneWithData, setCloneWithData] = useState(false);
    const [isIngesting, setIsIngesting] = useState<StorageConfig | null>(null);
    const [ingestTargetName, setIngestTargetName] = useState('');
    const [ingestRegion, setIngestRegion] = useState('');
    const [ingestDatabases, setIngestDatabases] = useState('app');
    const [ingestStorageUri, setIngestStorageUri] = useState('');
    const [isFinalizingCutover, setIsFinalizingCutover] = useState<StorageConfig | null>(null);
    const [cutoverValidate, setCutoverValidate] = useState(true);
    const [isShowingTopology, setIsShowingTopology] = useState<StorageConfig | null>(null);
    const [preFlightStatus, setPreFlightStatus] = useState<{ loading: boolean, valid?: boolean, error?: string, latency?: number } | null>(null);
    const [expandedHealthId, setExpandedHealthId] = useState<string | null>(null);

    useEffect(() => {
        fetchProjectStorage(projectId);
        // Fetch all projects for cross-project sharing
        fetch('/api/projects').then(res => res.json()).then(data => {
            if (data.success) {
                setAllProjects(data.projects.filter((p: import('@/types').Project) => p.id !== projectId));
            }
        });
    }, [projectId, fetchProjectStorage]);

    useEffect(() => {
        if (selectedImportProjectId) {
            fetch(`/api/projects/${selectedImportProjectId}/storage`).then(res => res.json()).then(data => {
                if (data.success) {
                    setImportableConnectors(data.storageConfigs);
                }
            });
        } else {
            setImportableConnectors([]);
        }
    }, [selectedImportProjectId]);

    useEffect(() => {
        if (isShowingGuide) {
            setEgressIps(getRegionalEgressIps(projectRegion || isShowingGuide.region || (isShowingGuide.metadata?.region as string)));
        } else {
            setEgressIps(null);
        }
    }, [isShowingGuide, projectRegion]);

    useEffect(() => {
        if (!isAdding && !editingId) return;

        // Auto-set envKey based on type if it's empty
        if (!envKey) {
            setEnvKey(getStorageEnvKey({ type }));
        }
    }, [type, isAdding, editingId, envKey]);

    const handleShare = async (storageId: string, targetId: string, action: 'share' | 'revoke') => {
        setIsSubmitting(true);
        try {
            const res = await fetch(`/api/projects/${projectId}/storage/${storageId}/share`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ targetProjectId: targetId, action }),
            });
            const data = await res.json();
            if (data.success) {
                toast.success(action === 'share' ? 'Resource shared' : 'Sharing revoked');
                if (onUpdate) onUpdate();
            } else {
                toast.error(data.error || 'Failed to update sharing');
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleAdd = async () => {
        if (!name.trim()) return;

        setIsSubmitting(true);
        try {
            const metadata: Record<string, unknown> = { provisioned: provision, autoSync };
            const sensitiveParams: Record<string, string> = {};

            if (autoSync || provision) {
                if (providerApiKey) sensitiveParams.providerApiKey = providerApiKey;
            }

            if (autoSync) {
                if (type === 'supabase') metadata.supabaseId = supabaseId;
                if (type === 'mongodb-atlas') {
                    metadata.groupId = mongodbGroupId;
                    metadata.clusterName = mongodbClusterName;
                }
                if (type === 'planetscale') {
                    metadata.organization = planetscaleOrg;
                    metadata.database = planetscaleDb;
                }
                if (type === 'neon') {
                    metadata.neonProjectId = neonProjectId;
                }
            }

            if (provision) {
                if (type === 'supabase') {
                    sensitiveParams.dbPassword = dbPassword;
                    metadata.organizationId = organizationId;
                }
            }

            const success = await addStorageConfig(projectId, {
                name,
                type,
                environment,
                envKey,
                region: region || undefined,
                providerProjectId: providerProjectId || undefined,
                branchingSettings: {
                    enabled: branchingEnabled,
                    template: branchingTemplate,
                    seedCommand: seedCommand || undefined
                },
                autoMigration: autoMigrationEnabled,
                migrationCommand: autoMigrationCommand,
                rollbackCommand: customRollbackCommand,
                ssl: sslRequired,
                metadata: {
                    ...metadata,
                    secretOnly,
                    nodes: type === 'cloud-spanner' && !useProcessingUnits ? spannerNodes : undefined,
                    processingUnits: type === 'cloud-spanner' && useProcessingUnits ? spannerUnits : undefined,
                    highAvailability: type.includes('cloud-sql') ? highAvailability : undefined,
                    pitrEnabled: type.includes('cloud-sql') ? pitrEnabled : undefined,
                    deletionProtection: type.includes('cloud-sql') ? deletionProtection : undefined,
                    region: region || undefined // Ensure it persists in metadata for backward compatibility
                }
            }, provision ? '' : connectionString, provision, sensitiveParams);

            if (success) {
                resetForm();
                if (onUpdate) onUpdate();
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleUpdateAutoPilot = async () => {
        if (!isManagingAutoPilot) return;
        setIsSubmitting(true);
        try {
            const success = await updateStorageConfig(projectId, isManagingAutoPilot.id, {
                autoScalingSettings: {
                    enabled: autoPilotEnabled,
                    minTier: autoPilotMinTier || undefined,
                    maxTier: autoPilotMaxTier || undefined,
                    targetCpuUtilization: autoPilotTargetCpu,
                    targetMemoryUtilization: autoPilotTargetMemory
                },
                autoMaintenanceWindow: autoMaintenanceEnabled
            });
            if (success) {
                setIsManagingAutoPilot(null);
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const fetchMigrations = useCallback(async (storageId: string) => {
        setIsLoadingMigrations(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/migrations`);
            const data = await response.json();
            if (data.success) {
                setMigrations(data.migrations);
            }
        } catch (e) {
            console.error('Failed to fetch migrations:', e);
        } finally {
            setIsLoadingMigrations(false);
        }
    }, [projectId]);

    const handleRunMigration = async () => {
        if (!isManagingMigrations) return;
        const result = await runProjectMigration(projectId, isManagingMigrations.id, migrationCommand);
        if (result.success) {
            // Trigger sync to show provisioning/busy status if applicable
            await syncStorageStatus(projectId, isManagingMigrations.id);
        }
    };

    const handleRunRollback = async () => {
        if (!isManagingMigrations) return;
        const result = await runProjectRollback(projectId, isManagingMigrations.id, rollbackCommand);
        if (result.success) {
            // Trigger sync to show provisioning/busy status if applicable
            await syncStorageStatus(projectId, isManagingMigrations.id);
        }
    };

    const handlePreviewSQL = async (migration: Migration) => {
        if (!isManagingMigrations) return;
        if (previewMigration?.name === migration.name) {
            setPreviewMigration(null);
            return;
        }

        setIsFetchingPreview(migration.id);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${isManagingMigrations.id}/migrations/content?name=${migration.name}&provider=${migration.provider || 'prisma'}`);
            const data = await response.json();
            if (data.success) {
                setPreviewMigration({
                    name: migration.name,
                    content: data.content,
                    provider: migration.provider
                });
            }
        } catch (e) {
            console.error('Failed to fetch migration content:', e);
        } finally {
            setIsFetchingPreview(null);
        }
    };

    // Watch for active migration completion to refresh the list
    useEffect(() => {
        if (!isManagingMigrations) return;
        const activeMigration = activeMigrations[isManagingMigrations.id];
        if (activeMigration && (activeMigration.status === 'SUCCESS' || activeMigration.status === 'FAILURE')) {
            fetchMigrations(isManagingMigrations.id);
        }
    }, [activeMigrations, isManagingMigrations, fetchMigrations]);

    const handleScale = async () => {
        if (!isScaling) return;
        setIsSubmitting(true);
        try {
            const metadata: Record<string, unknown> = {};
            if (isScaling.type.includes('cloud-sql')) {
                metadata.tier = scaleTier;
            } else if (isScaling.type === 'memorystore-redis') {
                metadata.memorySizeGb = scaleSizeGb;
            }

            const success = await updateStorageConfig(projectId, isScaling.id, {
                metadata
            });

            if (success) {
                setIsScaling(null);
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const handlePreFlightValidate = async () => {
        if (!connectionString.trim() && type !== 'firestore') return;

        setPreFlightStatus({ loading: true });
        try {
            const res = await fetch(`/api/projects/${projectId}/storage/validate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type, connectionString, metadata: { region } }),
            });
            const data = await res.json();
            if (data.success) {
                setPreFlightStatus({
                    loading: false,
                    valid: data.valid,
                    error: data.error,
                    latency: data.latency
                });
                if (data.valid) toast.success('Connection string verified');
                else toast.error('Connection verification failed');
            } else {
                throw new Error(data.error || 'Validation failed');
            }
        } catch (e) {
            setPreFlightStatus({
                loading: false,
                valid: false,
                error: e instanceof Error ? e.message : 'Validation failed'
            });
            toast.error('Pre-flight validation failed');
        }
    };

    const handleUpdate = async () => {
        if (!editingId || !name.trim()) return;

        setIsSubmitting(true);
        try {
            const success = await updateStorageConfig(projectId, editingId, {
                name,
                type,
                environment,
                envKey,
                region: region || undefined,
                providerProjectId: providerProjectId || undefined,
                branchingSettings: {
                    enabled: branchingEnabled,
                    template: branchingTemplate,
                    seedCommand: seedCommand || undefined
                },
                autoMigration: autoMigrationEnabled,
                migrationCommand: autoMigrationCommand,
                rollbackCommand: customRollbackCommand,
                ssl: sslRequired,
                metadata: {
                    secretOnly,
                    highAvailability: type.includes('cloud-sql') ? highAvailability : undefined,
                    pitrEnabled: type.includes('cloud-sql') ? pitrEnabled : undefined,
                    deletionProtection: type.includes('cloud-sql') ? deletionProtection : undefined,
                    region: region || undefined
                }
            }, connectionString);

            if (success) {
                resetForm();
                if (onUpdate) onUpdate();
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const resetForm = () => {
        setIsAdding(false);
        setEditingId(null);
        setPreFlightStatus(null);
        setName('');
        setConnectionString('');
        setEnvKey('');
        setType('cloud-sql-postgres');
        setEnvironment('both');
        setProvision(false);
        setAutoSync(false);
        setSecretOnly(false);
        setRegion('');
        setProviderProjectId('');
        setBranchingEnabled(false);
        setBranchingTemplate('{base}_{identifier}');
        setSeedCommand('');
        setAutoMigrationEnabled(false);
        setAutoMigrationCommand('prisma migrate deploy');
        setCustomRollbackCommand('prisma migrate resolve --rolled-back');
        setSslRequired(false);
        setHighAvailability(false);
        setPitrEnabled(false);
        setDeletionProtection(false);
        setProviderApiKey('');
        setSupabaseId('');
        setMongodbGroupId('');
        setMongodbClusterName('');
        setPlanetscaleOrg('');
        setPlanetscaleDb('');
        setNeonProjectId('');
    };

    const handleUpdateFailover = async () => {
        if (!isManagingFailover) return;
        setIsSubmitting(true);
        try {
            const success = await updateStorageConfig(projectId, isManagingFailover.id, {
                failoverSettings: {
                    enabled: failoverEnabled,
                    heartbeatThreshold: failoverThreshold,
                    autoPromote
                }
            });
            if (success) setIsManagingFailover(null);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleUpdateWeights = async () => {
        if (!isManagingReplicas) return;
        setIsSubmitting(true);
        try {
            const success = await updateStorageConfig(projectId, isManagingReplicas.id, {
                readWeights: replicaWeights
            });
            if (success) {
                toast.success('Replica weights updated');
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const startEditing = (config: StorageConfig) => {
        setEditingId(config.id);
        setName(config.name);
        setType(config.type);
        setEnvironment(config.environment);
        setEnvKey(config.envKey || '');
        setSecretOnly(!!config.metadata?.secretOnly);
        setRegion(config.region || (config.metadata?.region as string) || '');
        setProviderProjectId(config.providerProjectId || '');
        setBranchingEnabled(!!config.branchingSettings?.enabled);
        setBranchingTemplate(config.branchingSettings?.template || '{base}_{identifier}');
        setSeedCommand(config.branchingSettings?.seedCommand || '');
        setAutoMigrationEnabled(!!config.autoMigration);
        setAutoMigrationCommand(config.migrationCommand || 'prisma migrate deploy');
        setCustomRollbackCommand(config.rollbackCommand || 'prisma migrate resolve --rolled-back');
        setSslRequired(!!config.ssl);
        setAutoMaintenanceEnabled(!!config.autoMaintenanceWindow);
        setHighAvailability(!!config.metadata?.highAvailability);
        setPitrEnabled(!!config.metadata?.pitrEnabled);
        setDeletionProtection(!!config.metadata?.deletionProtection);
        setNeonProjectId((config.metadata?.neonProjectId as string) || '');
        setSupabaseId((config.metadata?.supabaseId as string) || '');
        setMongodbGroupId((config.metadata?.groupId as string) || '');
        setMongodbClusterName((config.metadata?.clusterName as string) || '');
        setPlanetscaleOrg((config.metadata?.organization as string) || '');
        setPlanetscaleDb((config.metadata?.database as string) || '');
        setConnectionString(''); // Don't show old connection string
        setIsAdding(false);
    };

    const handleDelete = async () => {
        if (!storageToDelete) return;

        try {
            const success = await deleteStorageConfig(projectId, storageToDelete.id, deleteResource);
            if (success && onUpdate) onUpdate();
        } finally {
            setStorageToDelete(null);
            setDeleteResource(false);
        }
    };

    const handleValidate = async (storageId: string) => {
        setValidatingId(storageId);
        try {
            const result = await validateStorageConnection(projectId, storageId);
            if (result.valid) {
                // Status is updated via store which updates projectStorageConfigs
            }
        } finally {
            setValidatingId(null);
        }
    };

    const handleSync = async (storageId: string) => {
        setSyncingId(storageId);
        try {
            await syncStorageStatus(projectId, storageId);
        } finally {
            setSyncingId(null);
        }
    };

    const handleBenchmark = async (storageId: string) => {
        setBenchmarkingId(storageId);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/benchmark`, {
                method: 'POST'
            });
            const data = await response.json();
            if (data.success) {
                toast.success('Performance benchmark completed');
                if (onUpdate) onUpdate();
                await fetchProjectStorage(projectId);
                const updated = storageConfigs.find(c => c.id === storageId);
                if (updated) setIsManagingBenchmark(updated);
            } else {
                toast.error(data.error || 'Benchmark failed');
            }
        } catch {
            toast.error('Failed to execute benchmark');
        } finally {
            setBenchmarkingId(null);
        }
    };

    const handleDiscover = async () => {
        setIsDiscovering(true);
        try {
            const res = await fetch(`/api/gcp/discover?projectId=${projectId}${providerProjectId ? `&gcpProjectId=${providerProjectId}` : ''}`);
            const data = await res.json();
            if (data.success) {
                setDiscoveredResources(data.resources);
                if (data.resources.length === 0) {
                    toast.info('No database resources discovered in project');
                } else {
                    toast.success(`Discovered ${data.resources.length} resources`);
                }
            } else {
                toast.error(data.error || 'Failed to discover resources');
            }
        } catch (e) {
            console.error('Discovery failed:', e);
            toast.error('Discovery failed');
        } finally {
            setIsDiscovering(false);
        }
    };

    const handleImportConnector = (sourceConnector: StorageConfig) => {
        setName(sourceConnector.name);
        setType(sourceConnector.type);
        setRegion(sourceConnector.region || (sourceConnector.metadata?.region as string) || '');
        setProviderProjectId(sourceConnector.providerProjectId || '');
        setEnvKey(sourceConnector.envKey || getStorageEnvKey(sourceConnector));
        setSslRequired(!!sourceConnector.ssl);
        // We'll clone this connector's configuration
        // In a real impl, we might want to just reference it, but cloning ensures isolation
        toast.success(`Imported configuration for ${sourceConnector.name}`);
        setSelectedImportProjectId('');
    };

    const handleApplyDiscovery = (resource: import('@/lib/gcp/discovery').DiscoveredResource) => {
        setName(resource.name);
        setRegion(resource.region);

        if (resource.type === 'cloud-sql') {
            const version = resource.metadata?.databaseVersion as string || '';
            setType(version.includes('MYSQL') ? 'cloud-sql-mysql' : 'cloud-sql-postgres');
        } else if (resource.type === 'memorystore-redis') {
            setType('memorystore-redis');
        } else if (resource.type === 'firestore') {
            setType('firestore');
        } else if (resource.type === 'supabase') {
            setType('supabase');
            setSupabaseId(resource.id);
            setAutoSync(true);
        } else if (resource.type === 'neon') {
            setType('neon');
            setNeonProjectId(resource.id);
            setAutoSync(true);
        } else if (resource.type === 'mongodb-atlas') {
            setType('mongodb-atlas');
            setMongodbClusterName(resource.name);
            setMongodbGroupId((resource.metadata?.groupId as string) || '');
            setAutoSync(true);
        }

        setDiscoveredResources([]);
        toast.success(`Applied settings for ${resource.name}`);
    };

    const handleReclaimResource = async (resource: import('@/lib/gcp/discovery').DiscoveredResource) => {
        if (!confirm(`Are you sure you want to RECLAIM ${resource.name}? This will permanently delete the resource from GCP.`)) return;

        setIsReclaiming(resource.id);
        try {
            const res = await fetch(`/api/gcp/discover?projectId=${projectId}&resourceId=${resource.id}&resourceType=${resource.type}&region=${resource.region}${providerProjectId ? `&gcpProjectId=${providerProjectId}` : ''}`, {
                method: 'DELETE'
            });
            const data = await res.json();
            if (data.success) {
                toast.success(data.message);
                // Refresh discovery list
                handleDiscover();
            } else {
                toast.error(data.error || 'Reclamation failed');
            }
        } catch (e) {
            console.error('Reclaim failed:', e);
            toast.error('Reclaim operation failed');
        } finally {
            setIsReclaiming(null);
        }
    };

    // Snapshot taken when the dialog opens, so the list the user reads is exactly the
    // list that gets deleted even if a background refresh lands mid-confirmation.
    const handlePurgeOrphans = () => {
        const orphans = discoveredResources.filter(r => r.isOrphaned);
        if (orphans.length === 0) return;
        setPurgeConfirmText('');
        setPurgeCandidates(orphans);
    };

    const confirmPurgeOrphans = async () => {
        if (purgeConfirmText.trim().toUpperCase() !== PURGE_CONFIRM_PHRASE) return;

        const orphans = purgeCandidates;
        setPurgeCandidates([]);
        setPurgeConfirmText('');

        let successCount = 0;
        const failures: string[] = [];

        for (const resource of orphans) {
            setIsReclaiming(resource.id);
            try {
                const res = await fetch(`/api/gcp/discover?projectId=${projectId}&resourceId=${resource.id}&resourceType=${resource.type}&region=${resource.region}${providerProjectId ? `&gcpProjectId=${providerProjectId}` : ''}`, {
                    method: 'DELETE'
                });
                if (res.ok) successCount++;
                else failures.push(resource.name);
            } catch {
                failures.push(resource.name);
            }
        }

        setIsReclaiming(null);
        if (successCount > 0) toast.success(`Successfully reclaimed ${successCount} resources`);
        if (failures.length > 0) toast.error(`Failed to reclaim: ${failures.join(', ')}`);
        handleDiscover();
    };

    const fetchMetrics = useCallback(async (storageId: string) => {
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/resource-metrics`);
            const data = await response.json();
            if (data.success) {
                setMetrics(prev => ({ ...prev, [storageId]: data.metrics }));
            }
        } catch (e) {
            console.error('Failed to fetch metrics:', e);
        }
    }, [projectId]);

    // Ref to track initial fetches and avoid thundering herd on state updates
    const initialFetchedRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        const activeConfigs = storageConfigs.filter(c => c.status === 'active' || c.status === 'error');
        const provisionedConfigs = activeConfigs.filter(c => !!c.metadata?.provisioned || c.type === 'bigquery' || c.type === 'cloud-spanner');

        // Initial fetch for new connectors
        provisionedConfigs.forEach(c => {
            if (!initialFetchedRef.current.has(`metrics-${c.id}`)) {
                fetchMetrics(c.id);
                initialFetchedRef.current.add(`metrics-${c.id}`);
            }
        });

        activeConfigs.forEach(c => {
            if (!initialFetchedRef.current.has(`health-${c.id}`)) {
                fetchStorageHealthHistory(projectId, c.id);
                initialFetchedRef.current.add(`health-${c.id}`);
            }
        });
    }, [storageConfigs, projectId, fetchMetrics, fetchStorageHealthHistory]);

    // Background refresh interval
    useEffect(() => {
        const interval = setInterval(() => {
            const activeConfigs = storageConfigs.filter(c => c.status === 'active' || c.status === 'error');
            const provisionedConfigs = activeConfigs.filter(c => !!c.metadata?.provisioned || c.type === 'bigquery' || c.type === 'cloud-spanner');

            provisionedConfigs.forEach(c => fetchMetrics(c.id));
            activeConfigs.forEach(c => fetchStorageHealthHistory(projectId, c.id));
        }, 60000);

        return () => clearInterval(interval);
    }, [projectId, fetchMetrics, fetchStorageHealthHistory, storageConfigs]);

    const handleRotate = async (storageId: string) => {
        const config = storageConfigs.find(c => c.id === storageId);
        const isAutoSync = !!config?.metadata?.autoSync;

        if (!rotateConnectionString.trim() && !isAutoSync) return;

        setIsSubmitting(true);
        try {
            const success = await rotateStorageCredentials(projectId, storageId, rotateConnectionString);
            if (success) {
                setIsRotating(null);
                setRotateConnectionString('');
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const fetchBackups = useCallback(async (storageId: string) => {
        setIsLoadingBackups(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/backups`);
            const data = await response.json();
            if (data.success) {
                setBackups(data.backups);
                // Phase 119: Load retention settings from metadata if available
                const config = storageConfigs.find(c => c.id === storageId);
                if (config?.metadata) {
                    setBackupRetentionDays((config.metadata.backupRetentionDays as number) || 7);
                    setTransactionLogRetentionDays((config.metadata.transactionLogRetentionDays as number) || 7);
                }
            }
        } catch (e) {
            console.error('Failed to fetch backups:', e);
        } finally {
            setIsLoadingBackups(false);
        }
    }, [projectId, storageConfigs]);

    const handleCreateBackup = async () => {
        if (!isManagingBackups) return;
        setIsSubmitting(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${isManagingBackups.id}/backups`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ description: backupDescription }),
            });
            const data = await response.json();
            if (data.success) {
                setBackupDescription('');
                fetchBackups(isManagingBackups.id);
                toast.success('Backup triggered successfully');
            }
        } catch (e) {
            console.error('Failed to create backup:', e);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleUpdateBackupPolicy = async () => {
        if (!isManagingBackups) return;
        setIsSubmitting(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${isManagingBackups.id}/backups`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    retentionDays: backupRetentionDays,
                    transactionLogRetentionDays
                }),
            });
            const data = await response.json();
            if (data.success) {
                toast.success('Backup retention policy updated');
                await syncStorageStatus(projectId, isManagingBackups.id);
            }
        } catch (e) {
            console.error('Failed to update policy:', e);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleUpdateAlerts = async () => {
        if (!isManagingAlerts) return;
        setIsSubmitting(true);
        try {
            const success = await updateStorageAlerts(projectId, isManagingAlerts.id, {
                enabled: alertsEnabled,
                cpuThreshold: alertCpu,
                memoryThreshold: alertMemory,
                diskThreshold: alertDisk,
                emailNotifications: alertEmailEnabled
            });
            if (success) {
                setIsManagingAlerts(null);
            }
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDiagnose = async () => {
        if (!isTroubleshooting) return;
        setIsDiagnosing(true);
        setDiagnosticResult(null);
        try {
            const result = await diagnoseStorageConnection(projectId, isTroubleshooting.id);
            if (result.success && result.diagnostic) {
                setDiagnosticResult(result.diagnostic);
            } else {
                toast.error('Diagnostic failed to complete');
            }
        } finally {
            setIsDiagnosing(false);
        }
    };

    const handleMigrateRegion = async () => {
        if (!isMigratingRegion) return;
        setIsSubmitting(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${isMigratingRegion.id}/migrate-region`, {
                method: 'POST'
            });
            const data = await response.json();
            if (data.success) {
                setIsMigratingRegion(null);
                await syncStorageStatus(projectId, isMigratingRegion.id);
                toast.success(data.message || 'Regional migration started');
            } else {
                toast.error(data.error || 'Failed to start migration');
            }
        } catch (e) {
            console.error('Migration error:', e);
            toast.error('An error occurred during regional migration');
        } finally {
            setIsSubmitting(false);
        }
    };

    const fetchGuardrails = useCallback(async (storageId: string) => {
        setIsLoadingGuardrails(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/guardrails`);
            const data = await response.json();
            if (data.success) {
                setGuardrailQueries(data.queries);
            }
        } catch (e) {
            console.error('Failed to fetch guardrails:', e);
        } finally {
            setIsLoadingGuardrails(false);
        }
    }, [projectId]);

    const fetchSessions = useCallback(async (storageId: string) => {
        setIsLoadingSessions(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/sessions`);
            const data = await response.json();
            if (data.success) {
                setSessions(data.sessions);
            }
        } catch (e) {
            console.error('Failed to fetch sessions:', e);
        } finally {
            setIsLoadingSessions(false);
        }
    }, [projectId]);

    const handleTerminateSession = async (storageId: string, sessionId: string) => {
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/sessions/terminate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ sessionId }),
            });
            const data = await response.json();
            if (data.success) {
                toast.success(`Session ${sessionId} terminated`);
                fetchSessions(storageId);
            } else {
                toast.error(data.error || 'Failed to terminate session');
            }
        } catch (e) {
            console.error('Failed to terminate session:', e);
            toast.error('Failed to terminate session');
        }
    };

    const fetchLogs = useCallback(async (storageId: string, severity?: string) => {
        setIsLoadingLogs(true);
        try {
            const url = `/api/projects/${projectId}/storage/${storageId}/logs${severity ? `?severity=${severity}` : ''}`;
            const response = await fetch(url);
            const data = await response.json();
            if (data.success) {
                setLogs(data.logs);
            } else {
                toast.error(data.error || 'Failed to fetch engine logs');
            }
        } catch (e) {
            console.error('Failed to fetch logs:', e);
            toast.error('Failed to fetch engine logs');
        } finally {
            setIsLoadingLogs(false);
        }
    }, [projectId]);

    const fetchTelemetry = useCallback(async (storageId: string) => {
        setIsLoadingTelemetry(true);
        try {
            // Phase 136: Support aggregated profiling in Telemetry UI
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/telemetry?aggregate=true`);
            const data = await response.json();
            if (data.success) {
                setTelemetryData(data.data);
            }
        } catch (e) {
            console.error('Failed to fetch telemetry:', e);
        } finally {
            setIsLoadingTelemetry(false);
        }
    }, [projectId]);

    const fetchRegressionReport = useCallback(async (storageId: string) => {
        setIsLoadingRegression(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${storageId}/performance-regression`);
            const data = await response.json();
            if (data.success) {
                setRegressionReport(data.report);
            }
        } catch (e) {
            console.error('Failed to fetch regression report:', e);
        } finally {
            setIsLoadingRegression(false);
        }
    }, [projectId]);

    const handleCutover = async () => {
        if (!isFinalizingCutover) return;
        setIsSubmitting(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${isFinalizingCutover.id}/cutover`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sourceStorageId: isFinalizingCutover.metadata?.ingestedFrom,
                    validate: cutoverValidate
                }),
            });
            const data = await response.json();
            if (data.success) {
                setIsFinalizingCutover(null);
                if (onUpdate) onUpdate();
                toast.success('Migration cutover completed successfully');
            } else {
                toast.error(data.error || 'Cutover failed');
            }
        } catch (e) {
            console.error('Cutover error:', e);
            toast.error('An error occurred during cutover orchestration');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleIngest = async () => {
        if (!isIngesting) return;
        setIsSubmitting(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${isIngesting.id}/ingest`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    targetName: ingestTargetName,
                    region: ingestRegion,
                    dbType: isIngesting.type.includes('postgres') || isIngesting.type === 'supabase' || isIngesting.type === 'neon' ? 'postgres' : 'mysql',
                    storageUri: ingestStorageUri,
                    databases: ingestDatabases
                }),
            });
            const data = await response.json();
            if (data.success) {
                setIsIngesting(null);
                setIngestTargetName('');
                setIngestDatabases('app');
                setIngestStorageUri('');
                if (onUpdate) onUpdate();
                toast.success('Migration to GCP Native started');
            } else {
                toast.error(data.error || 'Failed to start migration');
            }
        } catch (e) {
            console.error('Ingestion error:', e);
            toast.error('An error occurred during ingestion initiation');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleRestoreBackup = async (backupId: string, pointInTime?: string) => {
        if (!isManagingBackups) return;
        const confirmMsg = pointInTime
            ? `Are you sure you want to restore to ${pointInTime}? This will overwrite current data and the instance will be unavailable during the process.`
            : 'Are you sure you want to restore this backup? This will overwrite current data and the instance will be unavailable during the process.';

        if (!confirm(confirmMsg)) return;

        setIsSubmitting(true);
        try {
            const response = await fetch(`/api/projects/${projectId}/storage/${isManagingBackups.id}/backups/${backupId}/restore`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pointInTime }),
            });
            const data = await response.json();
            if (data.success) {
                setIsManagingBackups(null);
                setPitrTimestamp('');
                // Trigger sync to show provisioning status
                await syncStorageStatus(projectId, isManagingBackups.id);
                toast.success(pointInTime ? 'PITR restoration started' : 'Backup restoration started');
            } else {
                toast.error(data.error || 'Failed to start restoration');
            }
        } catch (e) {
            console.error('Failed to restore backup:', e);
            toast.error('An error occurred during restoration');
        } finally {
            setIsSubmitting(false);
        }
    };

    /** Things about one database that somebody should look at. */
    const issuesOf = (config: StorageConfig): StorageIssue[] => {
        const meta = config.metadata || {};
        const found: (StorageIssue | false | null | undefined)[] = [];
        const openOptimization = () => setIsManagingOptimization(config);
        const health = storageHealthOf(config);
        const recommendations = (meta.optimization as { recommendations?: import('@/lib/gcp/monitoring').ScalingRecommendation[] } | undefined)?.recommendations;
        const downgrade = recommendations?.find((r) => r.type === 'downgrade');
        const archival = meta.archivalReport as import('@/lib/gcp/monitoring').ArchivalReport | undefined;
        const deadlocks = meta.deadlockReport as import('@/types').DeadlockReport | undefined;
        const unusedIndexes = config.unusedIndexReport || (meta.unusedIndexReport as import('@/types').UnusedIndexReport | undefined);

        if (config.region && projectRegion && config.region !== projectRegion) {
            const canMove = config.type.includes('cloud-sql');
            found.push({
                id: 'region', tone: 'warn',
                label: canMove ? 'Far from your app. Move it' : 'Far from your app',
                detail: `The app runs in ${cityOf(projectRegion)} and this database in ${cityOf(config.region)}, so every query travels.`,
                onClick: canMove ? () => setIsMigratingRegion(config) : undefined,
            });
        }
        found.push(
            !!config.activeAlerts?.length && { id: 'alerts', tone: 'error', label: config.activeAlerts.length === 1 ? '1 alert' : `${config.activeAlerts.length} alerts`, detail: config.activeAlerts.join('\n') },
            !!meta.firewallSynced && meta.firewallStatus === 'DRIFT' && { id: 'firewall', tone: 'error', label: 'Firewall is out of date', detail: 'The addresses this app connects from have changed since the last update.' },
            !!meta.hasRegression && config.status === 'active' && {
                id: 'regression', tone: 'error', label: 'Slower since a deploy',
                onClick: () => { setIsManagingRegression(config); fetchRegressionReport(config.id); },
            },
            config.status === 'active' && health?.isPredictiveDegraded && { id: 'predictive', tone: 'warn', label: 'Response time is unsteady' },
            config.status === 'active' && !!meta.connectionLeak && { id: 'leak', tone: 'error', label: 'Connections stay open', onClick: () => setIsManagingLeaks(config) },
            config.saturationRisk?.hasRisk && { id: 'saturation', tone: 'error', label: `Close to its ${config.saturationRisk.resource} limit`, detail: config.saturationRisk.recommendation },
            config.noSqlSchemaReport?.hasDrift && { id: 'schema', tone: 'warn', label: 'Records differ in shape' },
            config.antiPatternReport?.hasAntiPatterns && { id: 'patterns', tone: 'warn', label: `${config.antiPatternReport.patterns.length} slow query patterns`, onClick: openOptimization },
            archival?.hasCandidates && { id: 'archival', tone: 'warn', label: 'Old data to archive', detail: `Could save about $${archival.totalPotentialSavingsMonthly} a month.`, onClick: openOptimization },
            deadlocks?.hasDeadlocks && { id: 'deadlocks', tone: 'error', label: 'Queries block each other', detail: `${deadlocks.totalDeadlocksLast24H} times in the last 24 hours.`, onClick: openOptimization },
            unusedIndexes?.hasUnusedIndexes && { id: 'indexes', tone: 'warn', label: 'Unused indexes', detail: `They take up ${unusedIndexes.totalWastedMb} MB.`, onClick: openOptimization },
            (meta.statisticsDrift as import('@/lib/gcp/monitoring').StatisticsDriftReport | undefined)?.hasDrift && { id: 'statistics', tone: 'warn', label: 'Statistics are out of date', onClick: openOptimization },
            (meta.complianceReport as import('@/types').ComplianceReport | undefined)?.hasRisk && { id: 'personal', tone: 'warn', label: 'Personal data found', onClick: () => setIsManagingCompliance(config) },
            (meta.securityReport as import('@/types').SecurityReport | undefined)?.activeThreats?.some((threat) => threat.status === 'ACTIVE') && { id: 'threats', tone: 'error', label: 'Security threat in the logs', onClick: () => setIsManagingSecurity(config) },
            !!meta.readyForCutover && !meta.cutoverComplete && { id: 'cutover', tone: 'info', label: 'Ready to switch over', onClick: () => setIsFinalizingCutover(config) },
            downgrade && { id: 'savings', tone: 'live', label: 'A smaller size would do', detail: `Could save about ${downgrade.estimatedSavings}.`, onClick: openOptimization },
        );

        // `actionable === false` means the platform cannot fix it automatically and an operator must
        // act (e.g. project-level roles on the SHARED service account). Offering a fix there is a dead
        // loop: click, success toast, same warning on the next sync.
        const risks = (meta.security as { risks?: { id: string; title: string; actionable?: boolean }[] } | undefined)?.risks || [];
        for (const risk of risks) {
            if (risk.actionable === false || !FIXABLE_RISKS.includes(risk.id)) continue;
            found.push({ id: risk.id, tone: 'error', label: `Fix: ${risk.title}`, onClick: () => { remediateStorageRisk(projectId, config.id, risk.id); } });
        }
        return found.filter((issue): issue is StorageIssue => !!issue);
    };

    /** How a database is set up. Nothing here needs a reaction. */
    const factsOf = (config: StorageConfig): StorageFact[] => {
        const meta = config.metadata || {};
        const reachable = (meta.security as { firewallVerified?: { reachable: boolean; latency: number } } | undefined)?.firewallVerified;
        return [
            !!meta.tier && { label: `Size ${meta.tier}` },
            config.type === 'bigquery' && config.bigqueryMetadata && { label: `${config.bigqueryMetadata.datasetId} (${config.bigqueryMetadata.location})` },
            !!config.connectionStringSecretId && { label: meta.secretOnly ? 'Kept in Secret Manager, not given to the app' : 'Password kept in Secret Manager' },
            config.ssl && { label: 'Encrypted connection' },
            (config.type.includes('cloud-sql') || config.type === 'cloud-spanner' || config.type === 'bigquery') && { label: 'Signs in with IAM' },
            config.branchingSettings?.enabled && { label: 'A branch for each pull request', detail: config.branchingSettings.template },
            config.autoMigration && { label: 'Migrates on deploy', detail: config.migrationCommand },
            config.autoScalingSettings?.enabled && { label: 'Resizes itself', detail: `${config.autoScalingSettings.minTier} to ${config.autoScalingSettings.maxTier}` },
            !!meta.highAvailability && { label: 'Runs in two zones' },
            !!meta.pitrEnabled && { label: 'Can go back to any moment' },
            !!meta.deletionProtection && { label: 'Protected from deletion' },
            !!meta.connectionPoolerEnabled && { label: 'Connection pooling' },
            !!meta.firewallSynced && meta.firewallStatus !== 'DRIFT' && { label: 'Firewall up to date' },
            reachable?.reachable && { label: 'Reachable through the firewall', detail: `${reachable.latency} ms` },
            !!config.sharedWithProjects?.length && { label: `Shared with ${config.sharedWithProjects.length} ${config.sharedWithProjects.length === 1 ? 'project' : 'projects'}` },
            !!meta.sharedFromProject && { label: 'Shared by another project' },
            config.rbacSettings?.enabled && { label: 'Access rules are on' },
            config.reliability && { label: `Reliability ${config.reliability.score} of 100`, detail: `Up ${config.reliability.uptime}% of the time` },
            config.lastSyncedAt && { label: `Synced ${ago(config.lastSyncedAt)}` },
            config.lastRotatedAt && { label: `Password changed ${ago(config.lastRotatedAt)}` },
        ].filter((fact): fact is StorageFact => !!fact);
    };

    /** Everything that can be done with a database. What does not apply to its type is left out. */
    const actionsOf = (config: StorageConfig) => {
        const active = config.status === 'active';
        const provisioned = active && !!config.metadata?.provisioned;
        const cloudSql = config.type.includes('cloud-sql');
        const list = (...actions: (StorageAction | false)[]) => actions.filter((action): action is StorageAction => !!action);

        return [
            {
                name: 'Watch',
                actions: list(
                    config.status === 'provisioning'
                        ? { label: 'Check progress', busy: syncingId === config.id, onClick: () => { handleSync(config.id); } }
                        : { label: 'Check connection', busy: validatingId === config.id, onClick: () => { handleValidate(config.id); } },
                    !!storageHealth[config.id]?.length && {
                        label: expandedHealthId === config.id ? 'Hide response times' : 'Response times',
                        onClick: () => {
                            if (expandedHealthId === config.id) return setExpandedHealthId(null);
                            setExpandedHealthId(config.id);
                            fetchStorageHealthHistory(projectId, config.id);
                        },
                    },
                    config.status !== 'provisioning' && { label: 'Query timings', onClick: () => { setIsManagingTelemetry(config); fetchTelemetry(config.id); } },
                    provisioned && cloudSql && { label: 'Who is connected', onClick: () => { setIsManagingSessions(config); fetchSessions(config.id); } },
                    { label: 'Logs', onClick: () => { setIsManagingLogs(config); fetchLogs(config.id); } },
                    provisioned && {
                        label: config.alertSettings?.enabled ? 'Alerts (on)' : 'Alerts',
                        onClick: () => {
                            setIsManagingAlerts(config);
                            setAlertsEnabled(config.alertSettings?.enabled || false);
                            setAlertCpu(config.alertSettings?.cpuThreshold || 80);
                            setAlertMemory(config.alertSettings?.memoryThreshold || 80);
                            setAlertDisk(config.alertSettings?.diskThreshold || 80);
                            setAlertEmailEnabled(config.alertSettings?.emailNotifications || false);
                        },
                    },
                    { label: 'Fix a connection problem', onClick: () => setIsTroubleshooting(config) },
                ),
            },
            {
                name: 'Data',
                actions: list(
                    provisioned && cloudSql && { label: 'Backups', onClick: () => { setIsManagingBackups(config); fetchBackups(config.id); } },
                    active && (config.type.includes('sql') || config.type === 'planetscale' || config.type === 'neon') && { label: 'Migrations', onClick: () => { setIsManagingMigrations(config); fetchMigrations(config.id); } },
                    active && (config.type.includes('sql') || config.type === 'firestore' || config.type === 'memorystore-redis') && { label: 'Import and export', onClick: () => setIsManagingPortability(config) },
                    ['supabase', 'mongodb-atlas', 'planetscale', 'neon'].includes(config.type) && active && {
                        label: 'Move to Google Cloud',
                        onClick: () => {
                            setIsIngesting(config);
                            setIngestTargetName(`${config.name}-NATIVE`);
                            setIngestRegion(projectRegion || (config.metadata?.region as string) || '');
                        },
                    },
                    { label: 'Copy to a project', onClick: () => { setIsCloningId(config.id); setTargetProjectId(projectId); setCloneWithData(false); } },
                    !config.metadata?.sharedFromProject && { label: 'Share with projects', onClick: () => setIsManagingSharing(config) },
                ),
            },
            {
                name: 'Speed and size',
                actions: list(
                    provisioned && (cloudSql || config.type === 'memorystore-redis') && {
                        label: 'Change the size',
                        onClick: () => {
                            setIsScaling(config);
                            setScaleTier((config.metadata?.tier as string) || 'db-f1-micro');
                            setScaleSizeGb((config.metadata?.memorySizeGb as number) || 1);
                        },
                    },
                    provisioned && (cloudSql || config.type === 'memorystore-redis' || config.type === 'neon') && {
                        label: config.autoScalingSettings?.enabled ? 'Resize by itself (on)' : 'Resize by itself',
                        onClick: () => {
                            setIsManagingAutoPilot(config);
                            setAutoPilotEnabled(config.autoScalingSettings?.enabled || false);
                            setAutoPilotMinTier(config.autoScalingSettings?.minTier || '');
                            setAutoPilotMaxTier(config.autoScalingSettings?.maxTier || '');
                            setAutoPilotTargetCpu(config.autoScalingSettings?.targetCpuUtilization || 70);
                            setAutoPilotTargetMemory(config.autoScalingSettings?.targetMemoryUtilization || 70);
                            setAutoMaintenanceEnabled(!!config.autoMaintenanceWindow);
                        },
                    },
                    active && !!config.metadata?.optimization && { label: 'Suggestions', onClick: () => setIsManagingOptimization(config) },
                    config.status !== 'provisioning' && { label: 'Run a speed test', busy: benchmarkingId === config.id, onClick: () => { handleBenchmark(config.id); } },
                    !!config.benchmarkReport && { label: `Speed test result (${config.benchmarkReport.score})`, onClick: () => setIsManagingBenchmark(config) },
                    active && config.type.includes('sql') && { label: 'Query limits', onClick: () => { setIsManagingGuardrails(config); fetchGuardrails(config.id); } },
                    provisioned && cloudSql && { label: 'Read replicas', onClick: () => { setIsManagingReplicas(config); setReplicaWeights(config.readWeights || {}); } },
                    provisioned && cloudSql && {
                        label: config.failoverSettings?.enabled ? 'Failover (on)' : 'Failover',
                        onClick: () => {
                            setIsManagingFailover(config);
                            setFailoverEnabled(config.failoverSettings?.enabled || false);
                            setFailoverThreshold(config.failoverSettings?.heartbeatThreshold || 3);
                            setAutoPromote(config.failoverSettings?.autoPromote || false);
                        },
                    },
                ),
            },
            {
                name: 'Access and setup',
                actions: list(
                    { label: 'Use it in your code', onClick: () => setIsShowingGuide(config) },
                    { label: 'Security', onClick: () => setIsManagingSecurity(config) },
                    { label: 'Access rules', onClick: () => setIsManagingRbac(config) },
                    !!config.topology && { label: 'How the app connects', onClick: () => setIsShowingTopology(config) },
                    { label: 'Change the password', onClick: () => setIsRotating(isRotating === config.id ? null : config.id) },
                    { label: 'Export as code', onClick: () => setIsManagingIaC(config) },
                    { label: 'Edit', onClick: () => startEditing(config) },
                    { label: 'Disconnect', danger: true, onClick: () => setStorageToDelete(config) },
                ),
            },
        ];
    };

    return (
        <Panel>
            <PanelTitle
                sub="Your app gets each address as an environment variable."
                action={!isAdding && !editingId && <Button variant="secondary" onClick={() => setIsAdding(true)}>Add a database</Button>}
            >
                Connected
            </PanelTitle>
            <div className="mt-6">
                {(isAdding || editingId) && (
                    <div className="mb-8 p-6 border border-[var(--border)] rounded-[20px] bg-[var(--background)] animate-fade-in space-y-6">
                        <div className="grid gap-5 sm:grid-cols-2">
                            <div className="grid content-start gap-2">
                                <Label htmlFor="db-name">Name</Label>
                                <Input id="db-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Main database" />
                            </div>
                            <div className="grid content-start gap-2">
                                <Label htmlFor="db-copy">Copy from another project</Label>
                                <NativeSelect id="db-copy" value={selectedImportProjectId} onChange={(e) => setSelectedImportProjectId(e.target.value)}>
                                    <option value="">Start empty</option>
                                    {allProjects.map(p => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </NativeSelect>
                            </div>
                            <div className="grid content-start gap-2 sm:col-span-2">
                                <Label htmlFor="db-gcp">Google Cloud project, if it is not the one Deployify uses</Label>
                                <div className="flex flex-wrap gap-3">
                                    <Input id="db-gcp" className="min-w-0 flex-1 basis-56" value={providerProjectId} onChange={(e) => setProviderProjectId(e.target.value)} placeholder="my-other-project" />
                                    <Button variant="secondary" onClick={handleDiscover} loading={isDiscovering}>Look for databases</Button>
                                </div>
                            </div>
                            <div className="space-y-2">
                                <Label className="text-sm font-semibold">Region</Label>
                                <Input
                                    value={region}
                                    onChange={(e) => setRegion(e.target.value)}
                                    placeholder="asia-south1"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-sm font-semibold">Type</Label>
                                <NativeSelect
                                    value={type}
                                    onChange={(e) => setType(e.target.value as StorageType)}
                                >
                                    <optgroup label="GCP native">
                                        {STORAGE_TYPES.filter(t => t.category === 'GCP native').map(t => (
                                            <option key={t.value} value={t.value}>{t.label}</option>
                                        ))}
                                    </optgroup>
                                    <optgroup label="Managed external">
                                        {STORAGE_TYPES.filter(t => t.category === 'External').map(t => (
                                            <option key={t.value} value={t.value} disabled={provision && (t.value !== 'neon' && t.value !== 'supabase')}>{t.label}</option>
                                        ))}
                                    </optgroup>
                                    <optgroup label="Other">
                                        {STORAGE_TYPES.filter(t => t.category === 'Other').map(t => (
                                            <option key={t.value} value={t.value} disabled={provision}>{t.label}</option>
                                        ))}
                                    </optgroup>
                                </NativeSelect>
                            </div>
                        </div>

                        {importableConnectors.length > 0 && (
                            <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg space-y-3 animate-in fade-in slide-in-from-top-2">
                                <div className="flex items-center justify-between border-b border-[var(--primary)]/10 pb-2">
                                    <Label className="text-sm font-semibold text-[var(--primary)]">Databases of that project</Label>
                                    <Button variant="ghost" size="sm" onClick={() => setSelectedImportProjectId('')} className="h-5 text-sm font-semibold">Cancel</Button>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {importableConnectors.map((conn) => (
                                        <button
                                            key={conn.id}
                                            onClick={() => handleImportConnector(conn)}
                                            className="flex flex-col items-start p-2 text-left border border-[var(--border)] rounded-[20px] bg-[var(--background)] hover:border-[var(--primary)] transition-colors"
                                        >
                                            <span className="text-sm font-semibold truncate w-full">{conn.name}</span>
                                            <div className="flex items-center gap-2 mt-1">
                                                <span className="text-sm text-[var(--muted-foreground)] px-1 bg-[var(--muted)]/20 rounded">{conn.type.replace(/-/g, ' ')}</span>
                                                {conn.region && <span className="text-sm text-[var(--muted-foreground)]">{conn.region}</span>}
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        {discoveredResources.length > 0 && (
                            <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg space-y-3 animate-in fade-in slide-in-from-top-2">
                                <div className="flex items-center justify-between border-b border-[var(--primary)]/10 pb-2">
                                    <div className="flex items-center gap-4">
                                        <Label className="text-sm font-semibold text-[var(--primary)]">Found in that project</Label>
                                        <div className="flex items-center gap-3">
                                            <span className="text-sm font-semibold text-[var(--success)]">{discoveredResources.filter(r => !r.isOrphaned).length} Active</span>
                                            <span className="text-sm font-semibold text-[var(--error)]">{discoveredResources.filter(r => r.isOrphaned).length} Orphaned</span>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        {discoveredResources.some(r => r.isOrphaned) && (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={handlePurgeOrphans}
                                                disabled={isReclaiming !== null}
                                                className="h-5 px-2 text-sm font-semibold text-[var(--error)] hover:bg-[var(--error)]/10"
                                            >
                                                Delete all unused
                                            </Button>
                                        )}
                                        <Button variant="ghost" size="sm" onClick={() => setDiscoveredResources([])} className="h-5 text-sm font-semibold">Clear</Button>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {discoveredResources.map((res) => (
                                        <div
                                            key={res.id}
                                            className={cn(
                                                "flex flex-col items-start p-2 text-left border rounded-md bg-[var(--background)] transition-colors group relative",
                                                res.isOrphaned ? "border-[var(--error)]/30" : "border-[var(--border)] hover:border-[var(--primary)]"
                                            )}
                                        >
                                            <button
                                                onClick={() => handleApplyDiscovery(res)}
                                                className="w-full flex flex-col items-start text-left text-sm font-semibold"
                                            >
                                                <div className="flex items-center justify-between w-full gap-2">
                                                    <span className="text-sm font-semibold truncate pr-6">{res.name}</span>
                                                    {res.isOrphaned && (
                                                        <span title={res.orphanReason} className="text-xs px-1 rounded bg-[var(--error)]/10 text-[var(--error)] font-semibold shrink-0">Orphaned</span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2 mt-1">
                                                    <span className="text-sm text-[var(--muted-foreground)] px-1 bg-[var(--muted)]/20 rounded">{res.type.replace(/-/g, ' ')}</span>
                                                    <span className="text-sm text-[var(--muted-foreground)]">{res.region}</span>
                                                </div>
                                            </button>

                                            {res.isOrphaned && (
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleReclaimResource(res);
                                                    }}
                                                    disabled={isReclaiming === res.id}
                                                    className="absolute top-1 right-1 h-6 w-6 text-[var(--error)] hover:bg-[var(--error)]/10 opacity-0 group-hover:opacity-100 transition-opacity"
                                                    title="Reclaim Resource"
                                                >
                                                    {isReclaiming === res.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                                                </Button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {!editingId && (
                            <div className="space-y-2">
                                <Label className="text-sm text-[var(--muted-foreground)]">How do you want to start?</Label>
                                <SegmentedControl
                                    options={[
                                        { value: 'connect', label: 'Connect existing' },
                                        { value: 'provision', label: 'Provision new' }
                                    ]}
                                    value={provision ? 'provision' : 'connect'}
                                    onChange={(v) => {
                                        setProvision(v === 'provision');
                                        if (v === 'provision' && (type !== 'neon' && type !== 'supabase' && (type === 'mongodb-atlas' || type === 'planetscale' || type === 'generic'))) {
                                            setType('cloud-sql-postgres');
                                        }
                                    }}
                                />
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {!provision ? (
                                <div className="space-y-6">
                                    <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                        <div className="space-y-0.5">
                                            <Label className="text-sm font-semibold">Keep it as a secret only</Label>
                                            <p className="text-sm text-[var(--muted-foreground)]">It is stored, but your app does not get it</p>
                                        </div>
                                        <input
                                            type="checkbox"
                                            checked={secretOnly}
                                            onChange={(e) => setSecretOnly(e.target.checked)}
                                            className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <Label className="text-sm font-semibold">Connection string</Label>
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={handlePreFlightValidate}
                                                disabled={preFlightStatus?.loading || (!connectionString && type !== 'firestore')}
                                                className="h-5 px-1.5 text-sm font-semibold text-[var(--primary)] hover:bg-[var(--primary)]/10"
                                            >
                                                {preFlightStatus?.loading ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <Zap className="w-3 h-3 mr-1" />}
                                                Test it
                                            </Button>
                                        </div>
                                        <Input
                                            type="password"
                                            value={connectionString}
                                            onChange={(e) => {
                                                setConnectionString(e.target.value);
                                                setPreFlightStatus(null);
                                            }}
                                            placeholder={editingId ? "Leave blank to keep the current secret" : "postgresql://user:password@host:port/db"}
                                            className="font-mono text-sm"
                                        />
                                        {preFlightStatus && !preFlightStatus.loading && (
                                            <div className={cn(
                                                "p-2 rounded border flex items-center justify-between gap-3 animate-in slide-in-from-top-1",
                                                preFlightStatus.valid ? "bg-[var(--success)]/5 border-[var(--success)]/20" : "bg-[var(--error)]/5 border-[var(--error)]/20"
                                            )}>
                                                <div className="flex items-center gap-2">
                                                    {preFlightStatus.valid ? <CheckCircle2 className="w-3 h-3 text-[var(--success)]" /> : <AlertCircle className="w-3 h-3 text-[var(--error)]" />}
                                                    <span className={cn("text-sm font-semibold", preFlightStatus.valid ? "text-[var(--success)]" : "text-[var(--error)]")}>
                                                        {preFlightStatus.valid ? 'Reachable' : (preFlightStatus.error || 'Unreachable')}
                                                    </span>
                                                </div>
                                                {preFlightStatus.latency !== undefined && (
                                                    <span className="text-sm font-mono font-semibold opacity-60">{preFlightStatus.latency}ms</span>
                                                )}
                                            </div>
                                        )}
                                        <p className="text-sm text-[var(--muted-foreground)] flex items-center gap-1.5">
                                            <AlertCircle className="w-3.5 h-3.5" />
                                            Kept in Google Secret Manager.
                                        </p>
                                    </div>
                                    {(type === 'supabase' || type === 'mongodb-atlas' || type === 'planetscale' || type === 'neon') && !secretOnly && (
                                        <div className="space-y-4">
                                            <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                                <div className="space-y-0.5">
                                                    <Label className="text-sm font-semibold">Require SSL</Label>
                                                    <p className="text-sm text-[var(--muted-foreground)]">Refuse connections that are not encrypted</p>
                                                </div>
                                                <input
                                                    type="checkbox"
                                                    checked={sslRequired}
                                                    onChange={(e) => setSslRequired(e.target.checked)}
                                                    className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                                />
                                            </div>

                                            {!editingId && (
                                                <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                                    <div className="space-y-0.5">
                                                        <Label className="text-sm font-semibold">Fetch the password for me</Label>
                                                        <p className="text-sm text-[var(--muted-foreground)]">Uses the API of the provider</p>
                                                    </div>
                                                    <input
                                                        type="checkbox"
                                                        checked={autoSync}
                                                        onChange={(e) => setAutoSync(e.target.checked)}
                                                        className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                                    />
                                                </div>
                                            )}

                                            {autoSync && (
                                                <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg space-y-4 animate-in slide-in-from-top-2">
                                                    <div className="space-y-2">
                                                        <Label className="text-sm text-[var(--muted-foreground)]">API key of the provider</Label>
                                                        <Input
                                                            type="password"
                                                            value={providerApiKey}
                                                            onChange={(e) => setProviderApiKey(e.target.value)}
                                                            placeholder="Enter provider API key..."
                                                            className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                        />
                                                    </div>

                                                    {type === 'supabase' && (
                                                        <div className="space-y-2">
                                                            <Label className="text-sm text-[var(--muted-foreground)]">Supabase Project ID</Label>
                                                            <Input
                                                                value={supabaseId}
                                                                onChange={(e) => setSupabaseId(e.target.value)}
                                                                placeholder="e.g. abcdefghijklmnop"
                                                                className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                            />
                                                        </div>
                                                    )}

                                                    {type === 'mongodb-atlas' && (
                                                        <div className="grid grid-cols-2 gap-4">
                                                            <div className="space-y-2">
                                                                <Label className="text-sm text-[var(--muted-foreground)]">Group ID</Label>
                                                                <Input
                                                                    value={mongodbGroupId}
                                                                    onChange={(e) => setMongodbGroupId(e.target.value)}
                                                                    placeholder="Atlas group ID"
                                                                    className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                                />
                                                            </div>
                                                            <div className="space-y-2">
                                                                <Label className="text-sm text-[var(--muted-foreground)]">Cluster Name</Label>
                                                                <Input
                                                                    value={mongodbClusterName}
                                                                    onChange={(e) => setMongodbClusterName(e.target.value)}
                                                                    placeholder="cluster0"
                                                                    className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                                />
                                                            </div>
                                                        </div>
                                                    )}

                                                    {type === 'planetscale' && (
                                                        <div className="grid grid-cols-2 gap-4">
                                                            <div className="space-y-2">
                                                                <Label className="text-sm text-[var(--muted-foreground)]">Organization</Label>
                                                                <Input
                                                                    value={planetscaleOrg}
                                                                    onChange={(e) => setPlanetscaleOrg(e.target.value)}
                                                                    placeholder="Org name"
                                                                    className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                                />
                                                            </div>
                                                            <div className="space-y-2">
                                                                <Label className="text-sm text-[var(--muted-foreground)]">Database</Label>
                                                                <Input
                                                                    value={planetscaleDb}
                                                                    onChange={(e) => setPlanetscaleDb(e.target.value)}
                                                                    placeholder="DB name"
                                                                    className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                                />
                                                            </div>
                                                        </div>
                                                    )}

                                                    {type === 'neon' && (
                                                        <div className="space-y-2">
                                                            <Label className="text-sm text-[var(--muted-foreground)]">Neon Project ID</Label>
                                                            <Input
                                                                value={neonProjectId}
                                                                onChange={(e) => setNeonProjectId(e.target.value)}
                                                                placeholder="e.g. ep-mock-123456"
                                                                className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                            />
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg flex items-start gap-3">
                                        <Activity className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" />
                                        <div className="text-sm text-[var(--muted-foreground)]">
                                            Deployify will automatically provision a new <strong>{type.replace(/-/g, ' ')}</strong> instance in your project&apos;s default region and manage all credentials.
                                        </div>
                                    </div>

                                    {type === 'cloud-spanner' && (
                                        <div className="space-y-4 p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg">
                                            <div className="flex items-center justify-between">
                                                <Label className="text-sm font-semibold">Capacity</Label>
                                                <SegmentedControl
                                                    options={[
                                                        { value: 'units', label: 'Processing units' },
                                                        { value: 'nodes', label: 'Nodes' }
                                                    ]}
                                                    value={useProcessingUnits ? 'units' : 'nodes'}
                                                    onChange={(v) => setUseProcessingUnits(v === 'units')}
                                                    className="h-6"
                                                />
                                            </div>

                                            {useProcessingUnits ? (
                                                <div className="space-y-2">
                                                    <div className="flex items-center justify-between">
                                                        <span className="text-sm text-[var(--muted-foreground)]">Units (100-1000)</span>
                                                        <span className="text-sm font-mono font-semibold text-[var(--primary)]">{spannerUnits} PU</span>
                                                    </div>
                                                    <input
                                                        type="range"
                                                        min="100"
                                                        max="1000"
                                                        step="100"
                                                        value={spannerUnits}
                                                        onChange={(e) => setSpannerUnits(parseInt(e.target.value))}
                                                        className="w-full accent-[var(--primary)] h-1"
                                                    />
                                                </div>
                                            ) : (
                                                <div className="space-y-2">
                                                    <div className="flex items-center justify-between">
                                                        <span className="text-sm text-[var(--muted-foreground)]">Nodes (1-3)</span>
                                                        <span className="text-sm font-mono font-semibold text-[var(--primary)]">{spannerNodes} node(s)</span>
                                                    </div>
                                                    <input
                                                        type="range"
                                                        min="1"
                                                        max="3"
                                                        step="1"
                                                        value={spannerNodes}
                                                        onChange={(e) => setSpannerNodes(parseInt(e.target.value))}
                                                        className="w-full accent-[var(--primary)] h-1"
                                                    />
                                                </div>
                                            )}

                                            <p className="text-sm text-[var(--muted-foreground)] opacity-60 leading-tight">
                                                1 node is equivalent to 1000 processing units. Processing units provide more granular scaling for smaller workloads.
                                            </p>
                                        </div>
                                    )}

                                    {type.includes('cloud-sql') && (
                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                            <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                                <div className="space-y-0.5">
                                                    <Label className="text-sm font-semibold">Two zones</Label>
                                                    <p className="text-sm text-[var(--muted-foreground)]">Keeps working if one zone fails</p>
                                                </div>
                                                <input
                                                    type="checkbox"
                                                    checked={highAvailability}
                                                    onChange={(e) => setHighAvailability(e.target.checked)}
                                                    className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                                />
                                            </div>
                                            <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                                <div className="space-y-0.5">
                                                    <Label className="text-sm font-semibold">Go back in time</Label>
                                                    <p className="text-sm text-[var(--muted-foreground)]">Restore to any moment</p>
                                                </div>
                                                <input
                                                    type="checkbox"
                                                    checked={pitrEnabled}
                                                    onChange={(e) => setPitrEnabled(e.target.checked)}
                                                    className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                                />
                                            </div>
                                            <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                                <div className="space-y-0.5">
                                                    <Label className="text-sm font-semibold">Protect from deletion</Label>
                                                    <p className="text-sm text-[var(--muted-foreground)]">Blocks an accidental delete</p>
                                                </div>
                                                <input
                                                    type="checkbox"
                                                    checked={deletionProtection}
                                                    onChange={(e) => setDeletionProtection(e.target.checked)}
                                                    className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                                />
                                            </div>
                                        </div>
                                    )}

                                    {(type === 'neon' || type === 'supabase') && !secretOnly && (
                                        <div className="space-y-4 pt-2">
                                            <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg space-y-4">
                                                <div className="space-y-2">
                                                    <Label className="text-sm text-[var(--muted-foreground)]">API key of the provider</Label>
                                                    <Input
                                                        type="password"
                                                        value={providerApiKey}
                                                        onChange={(e) => setProviderApiKey(e.target.value)}
                                                        placeholder="Enter provider API key..."
                                                        className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                    />
                                                </div>

                                                {type === 'supabase' && (
                                                    <div className="grid grid-cols-2 gap-4">
                                                        <div className="space-y-2">
                                                            <Label className="text-sm text-[var(--muted-foreground)]">Organization ID</Label>
                                                            <Input
                                                                value={organizationId}
                                                                onChange={(e) => setOrganizationId(e.target.value)}
                                                                placeholder="Supabase org ID"
                                                                className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                            />
                                                        </div>
                                                        <div className="space-y-2">
                                                            <Label className="text-sm text-[var(--muted-foreground)]">Database password</Label>
                                                            <Input
                                                                type="password"
                                                                value={dbPassword}
                                                                onChange={(e) => setDbPassword(e.target.value)}
                                                                placeholder="Min 12 chars"
                                                                className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                            />
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                                    <div className={cn("space-y-6 transition-opacity", secretOnly && "opacity-40 pointer-events-none")}>
                                        <div className="space-y-2">
                                            <Label className="text-sm font-semibold">Environment variable</Label>
                                            <Input
                                    value={envKey}
                                    onChange={(e) => setEnvKey(e.target.value)}
                                    placeholder="DATABASE_URL"
                                    disabled={secretOnly}
                                    className="font-mono text-sm"
                                />
                                            <p className="text-sm text-[var(--muted-foreground)]">
                                                {secretOnly ? "Auto-injection is disabled in Secret Only mode." : "This key will be injected into your application at runtime."}
                                            </p>
                                        </div>

                                        <div className="space-y-4 pt-2">
                                            <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                                <div className="space-y-0.5">
                                                    <div className="flex items-center gap-2">
                                                        <Label className="text-sm font-semibold">A branch for each pull request</Label>
                                                        <span className="text-xs px-1.5 py-0.5 rounded bg-[var(--primary)]/10 text-[var(--primary)] font-semibold border border-[var(--primary)]/20">Beta</span>
                                                    </div>
                                                    <p className="text-sm text-[var(--muted-foreground)]">Previews never touch production data</p>
                                                </div>
                                                <input
                                                    type="checkbox"
                                                    checked={branchingEnabled}
                                                    onChange={(e) => setBranchingEnabled(e.target.checked)}
                                                    className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                                />
                                            </div>

                                            {branchingEnabled && (
                                                <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg space-y-4 animate-in slide-in-from-top-2">
                                                    <div className="space-y-2">
                                                        <Label className="text-sm text-[var(--muted-foreground)]">Name of the branch</Label>
                                                        <Input
                                                            value={branchingTemplate}
                                                            onChange={(e) => setBranchingTemplate(e.target.value)}
                                                            placeholder="{base}_{identifier}"
                                                            className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                        />
                                                        <p className="text-sm text-[var(--muted-foreground)]/70">
                                                            Use <code className="text-[var(--primary)]">{'{base}'}</code> for original name and <code className="text-[var(--primary)]">{'{identifier}'}</code> for branch/pr name.
                                                        </p>
                                                    </div>

                                                    <div className="space-y-2">
                                                        <Label className="text-sm text-[var(--muted-foreground)]">Command that fills it</Label>
                                                        <Input
                                                            value={seedCommand}
                                                            onChange={(e) => setSeedCommand(e.target.value)}
                                                            placeholder="e.g. npx prisma db seed"
                                                            className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                        />
                                                        <p className="text-sm text-[var(--muted-foreground)]/70">
                                                            Exports <code className="text-[var(--primary)]">$DATABASE_URL</code> (or the name you chose) to the build.
                                                        </p>
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {(type.includes('sql') || type === 'planetscale' || type === 'supabase' || type === 'neon' || type === 'memorystore-redis') && (
                                            <div className="space-y-4 pt-2 border-t border-[var(--border)] mt-4">
                                                <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                                    <div className="space-y-0.5">
                                                        <Label className="text-sm font-semibold">Migrate on deploy</Label>
                                                        <p className="text-sm text-[var(--muted-foreground)]">Runs your migrations before the new version goes live</p>
                                                    </div>
                                                    <input
                                                        type="checkbox"
                                                        checked={autoMigrationEnabled}
                                                        onChange={(e) => setAutoMigrationEnabled(e.target.checked)}
                                                        className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                                    />
                                                </div>

                                                {autoMigrationEnabled && (
                                                    <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg space-y-4 animate-in slide-in-from-top-2">
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                            <div className="space-y-2">
                                                                <Label className="text-sm text-[var(--muted-foreground)]">Migration command</Label>
                                                                <Input
                                                                    value={autoMigrationCommand}
                                                                    onChange={(e) => setAutoMigrationCommand(e.target.value)}
                                                                    placeholder="e.g. prisma migrate deploy"
                                                                    className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                                />
                                                            </div>
                                                            <div className="space-y-2">
                                                                <Label className="text-sm text-[var(--muted-foreground)]">Command to undo it</Label>
                                                                <Input
                                                                    value={customRollbackCommand}
                                                                    onChange={(e) => setCustomRollbackCommand(e.target.value)}
                                                                    placeholder="e.g. prisma migrate resolve --rolled-back"
                                                                    className="h-8 text-sm font-mono placeholder:text-sm font-semibold"
                                                                />
                                                            </div>
                                                        </div>
                                                        <p className="text-sm text-[var(--muted-foreground)]/70">
                                                            Migration executed after build. Rollback is triggered manually from the dashboard.
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm text-[var(--muted-foreground)]">Used by</Label>
                            <SegmentedControl
                                options={[
                                    { value: 'both', label: 'All environments' },
                                    { value: 'production', label: 'Production only' },
                                    { value: 'preview', label: 'Preview only' }
                                ]}
                                value={environment}
                            onChange={(v) => setEnvironment(v as 'production' | 'preview' | 'both')}
                            />
                        </div>

                        <div className="flex justify-end gap-3 pt-2">
                            <Button
                                variant="ghost"
                                onClick={resetForm}
                                disabled={isSubmitting}
                                className="text-sm font-semibold"
                            >
                                Cancel
                            </Button>
                            <MovingBorderButton
                                onClick={editingId ? handleUpdate : handleAdd}
                                disabled={isSubmitting || !name}
                                loading={isSubmitting}
                                className="text-sm font-semibold"
                            >
                                {editingId ? 'Save changes' : 'Add the database'}
                            </MovingBorderButton>
                        </div>
                    </div>
                )}

                {isLoading ? (
                    <div className="space-y-4">
                        <Skeleton className="h-20 w-full rounded-xl" />
                        <Skeleton className="h-20 w-full rounded-xl" />
                    </div>
                ) : storageConfigs.length === 0 ? (
                    <EmptyState
                        title="No databases connected"
                        description="Connect your GCP-native databases or external providers like Supabase to automate credential management."
                    />
                ) : (
                    <ul className="divide-y divide-[var(--border)]">
                        {storageConfigs.map((config) => (
                            <StorageRow
                                key={config.id}
                                config={config}
                                checking={validatingId === config.id}
                                issues={issuesOf(config)}
                                facts={factsOf(config)}
                                groups={actionsOf(config)}
                            >
                                        {expandedHealthId === config.id && storageHealth[config.id] && (
                                            <div className="mt-3 p-4 bg-[var(--card)] border border-[var(--primary)]/20 rounded-[20px] space-y-4 animate-in slide-in-from-top-2 fade-in">
                                                <div className="flex items-center justify-between">
                                                    <div className="flex items-center gap-2">
                                                        <Activity className="w-4 h-4 text-[var(--primary)]" />
                                                        <span className="text-sm font-semibold">Response times</span>
                                                    </div>
                                                    <span className="text-sm text-[var(--muted-foreground)]">Last 7 days</span>
                                                </div>
                                                <ConnectivityHealthChart
                                                    data={storageHealth[config.id]}
                                                    height={60}
                                                    showStats={true}
                                                />
                                                <div className="p-3 bg-[var(--primary)]/5 border border-[var(--primary)]/10 rounded-[20px]">
                                                    <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                                        Historical latency baselining assists in detecting network jitter and regional congestion. Healthy connectors should maintain a stable trend line within 2x of the established baseline.
                                                    </p>
                                                </div>
                                            </div>
                                        )}
                                        {!!config.metadata?.readyForCutover && !config.metadata?.cutoverComplete && (
                                            <div className="mt-3 p-3 bg-[var(--primary)]/5 border border-[var(--primary)]/30 rounded-[20px] flex items-start justify-between gap-3 animate-in fade-in slide-in-from-top-2">
                                                <div className="flex items-start gap-2.5">
                                                    <Zap className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
                                                    <div>
                                                        <p className="text-sm font-semibold text-[var(--primary)]">The copy is ready</p>
                                                        <p className="text-sm font-semibold text-[var(--foreground)]">Every project that uses the old database can switch to the new one.</p>
                                                        <p className="text-sm text-[var(--muted-foreground)] mt-0.5">Their connection string changes. Your data was copied already.</p>
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-2 shrink-0">
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setIsTroubleshooting(config);
                                                            setTimeout(handleDiagnose, 100);
                                                        }}
                                                        className="h-7 px-3 text-sm font-semibold border-[var(--primary)]/30 text-[var(--primary)] hover:bg-[var(--primary)]/10"
                                                    >
                                                        Check it first
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        onClick={() => setIsFinalizingCutover(config)}
                                                        className="h-7 px-3 text-sm font-semibold bg-[var(--primary)] hover:bg-[var(--primary)]/90"
                                                    >
                                                        Switch over
                                                    </Button>
                                                </div>
                                            </div>
                                        )}
                                        {(config.metadata?.workloadShift as unknown as WorkloadShift)?.shifted && (
                                            <div className="mt-3 p-3 bg-[var(--warning)]/5 border border-[var(--warning)]/30 rounded-[20px] flex items-start justify-between gap-3 animate-pulse">
                                                <div className="flex items-start gap-2.5">
                                                    <TrendingUp className="w-3.5 h-3.5 text-[var(--warning)] shrink-0 mt-0.5" />
                                                    <div>
                                                        <p className="text-sm font-semibold text-[var(--warning)]">The workload has changed</p>
                                                        <p className="text-sm font-semibold text-[var(--foreground)]">{(config.metadata?.workloadShift as unknown as WorkloadShift)?.reason}</p>
                                                        <p className="text-sm text-[var(--muted-foreground)] mt-0.5">Rec: {(config.metadata?.workloadShift as unknown as WorkloadShift)?.recommendation}</p>
                                                    </div>
                                                </div>
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        const shift = config.metadata?.workloadShift as unknown as WorkloadShift;
                                                        if (shift?.recommendation?.toLowerCase().includes('replica')) {
                                                            setIsManagingReplicas(config);
                                                            setReplicaWeights(config.readWeights || {});
                                                        } else {
                                                            setIsManagingOptimization(config);
                                                        }
                                                    }}
                                                    className="h-7 px-2 text-sm font-semibold border-[var(--warning)]/30 text-[var(--warning)] hover:bg-[var(--warning)]/10 shrink-0"
                                                >
                                                    Resolve
                                                </Button>
                                            </div>
                                        )}
                                        {(!!config.metadata?.provisioned || config.type === 'bigquery' || config.type === 'cloud-spanner') && config.status === 'active' && (
                                            <div className="space-y-3">
                                                {metrics[config.id] && (
                                                    <div className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
                                                        {([
                                                            ['Processor', metrics[config.id].cpuUtilization],
                                                            ['Memory', metrics[config.id].memoryUtilization],
                                                            ['Disk', metrics[config.id].diskUtilization],
                                                            ['Connections', metrics[config.id].connectionSaturation],
                                                        ] as const).map(([label, percent]) => percent !== undefined && (
                                                            <BarRow key={label} name={label} value={`${percent}%`} percent={percent} />
                                                        ))}
                                                    </div>
                                                )}

                                                {config.type.includes('cloud-sql') && !!config.metadata?.maintenanceRecommendation && (
                                                    <div className="mt-2 flex items-center justify-between text-sm text-[var(--muted-foreground)]/60 bg-[var(--muted)]/5 p-1.5 rounded border border-[var(--border)]">
                                                        <div className="flex items-center gap-2">
                                                            <HistoryIcon className="w-3 h-3" />
                                                            <span>Recommended Maintenance: {['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][(config.metadata.maintenanceRecommendation as {day: number}).day]} @ {(config.metadata.maintenanceRecommendation as {hour: number}).hour}:00</span>
                                                        </div>
                                                        {!config.metadata.maintenanceWindowSynced && (
                                                            <button
                                                                onClick={() => remediateStorageRisk(projectId, config.id, 'maintenance_window_misalignment')}
                                                                className="text-[var(--primary)] hover:underline"
                                                            >
                                                                Use this time
                                                            </button>
                                                        )}
                                                    </div>
                                                )}

                                                {metrics[config.id]?.poolingRecommendation && !config.metadata?.connectionPoolerEnabled && (
                                                    <div className="p-3 bg-[var(--info)]/5 border border-[var(--info)]/30 rounded-[20px] flex items-start justify-between gap-3 animate-pulse">
                                                        <div className="flex items-start gap-3">
                                                            <ShieldCheck className="w-4 h-4 text-[var(--info)] shrink-0 mt-0.5" />
                                                            <div>
                                                                <p className="text-sm font-semibold text-[var(--info)]">Suggestion</p>
                                                                <p className="text-sm font-semibold text-[var(--foreground)]">{metrics[config.id]?.poolingRecommendation}</p>
                                                            </div>
                                                        </div>
                                                        <Button
                                                            size="sm"
                                                            onClick={() => updateStorageConfig(projectId, config.id, { connectionPoolerEnabled: true })}
                                                            className="h-7 px-3 text-sm font-semibold bg-[var(--info)] hover:bg-[var(--info)]/90 shrink-0"
                                                        >
                                                            Turn on pooling
                                                        </Button>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                        {isRotating === config.id && (
                                            <div className="mt-3 p-3 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-lg space-y-3 animate-fade-in">
                                                {config.metadata?.autoSync ? (
                                                    <div className="space-y-2">
                                                        <p className="text-sm text-[var(--muted-foreground)]">
                                                            This connector supports automated rotation via provider API.
                                                        </p>
                                                        <div className="flex items-center gap-3">
                                                            <div className="flex-1 space-y-1.5">
                                                                <Label className="text-sm font-semibold">New connection string, if you have one</Label>
                                                                <Input
                                                                    type="password"
                                                                    value={rotateConnectionString}
                                                                    onChange={(e) => setRotateConnectionString(e.target.value)}
                                                                    placeholder="Paste new connection string..."
                                                                    className="font-mono text-sm font-semibold h-8 placeholder:text-sm font-semibold"
                                                                />
                                                            </div>
                                                            <Button
                                                                size="sm"
                                                                onClick={() => handleRotate(config.id)}
                                                                disabled={isSubmitting}
                                                                className="h-10 px-4 text-sm font-semibold bg-[var(--primary)] border border-[var(--primary)]/30 hover:bg-[var(--primary)]/90"
                                                            >
                                                                {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-2" /> : <RefreshCw className="w-3.5 h-3.5 mr-2" />}
                                                                Sync & Rotate via API
                                                            </Button>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-1.5">
                                                        <Label className="text-sm font-semibold">New connection string</Label>
                                                        <Input
                                                            type="password"
                                                            value={rotateConnectionString}
                                                            onChange={(e) => setRotateConnectionString(e.target.value)}
                                                            placeholder="Paste new connection string..."
                                                            className="font-mono text-sm font-semibold h-8 placeholder:text-sm font-semibold"
                                                        />
                                                    </div>
                                                )}
                                                <div className="flex items-center justify-between">
                                                    <div className="flex items-center gap-2">
                                                        {isSubmitting && (
                                                            <div className="flex items-center gap-2 animate-pulse">
                                                                <Loader2 className="w-3 h-3 animate-spin text-[var(--primary)]" />
                                                                <span className="text-sm font-semibold text-[var(--primary)]">Refreshing services...</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                    <div className="flex justify-end gap-2">
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            onClick={() => {
                                                                setIsRotating(null);
                                                                setRotateConnectionString('');
                                                            }}
                                                            disabled={isSubmitting}
                                                            className="h-7 text-sm font-semibold"
                                                        >
                                                            Cancel
                                                        </Button>
                                                        <Button
                                                            size="sm"
                                                            onClick={() => handleRotate(config.id)}
                                                            disabled={isSubmitting || (!config.metadata?.autoSync && !rotateConnectionString)}
                                                            className="h-7 text-sm font-semibold bg-[var(--primary)]"
                                                        >
                                                            {config.metadata?.autoSync ? 'Rotate via Override' : 'Rotate Credentials'}
                                                        </Button>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                            </StorageRow>
                        ))}
                    </ul>
                )}
            </div>

            <ConfirmationModal
                isOpen={purgeCandidates.length > 0}
                onClose={() => { setPurgeCandidates([]); setPurgeConfirmText(''); }}
                onConfirm={confirmPurgeOrphans}
                variant="destructive"
                title={`Delete ${purgeCandidates.length} GCP ${purgeCandidates.length === 1 ? 'resource' : 'resources'}`}
                confirmText={`Delete ${purgeCandidates.length} ${purgeCandidates.length === 1 ? 'resource' : 'resources'}`}
                confirmDisabled={purgeConfirmText.trim().toUpperCase() !== PURGE_CONFIRM_PHRASE}
                description={
                    <div className="space-y-4">
                        <div className="p-3 bg-[var(--error)]/5 border border-[var(--error)]/20 rounded-[20px] flex items-start gap-2">
                            <AlertCircle className="w-3.5 h-3.5 text-[var(--error)] shrink-0 mt-0.5" />
                            <p className="text-xs font-medium text-[var(--error)] leading-relaxed">
                                These databases and everything in them will be deleted for good. Nobody can bring them back.
                            </p>
                        </div>

                        <div className="space-y-1 max-h-56 overflow-y-auto border border-[var(--border)] rounded-[20px] p-2 bg-[var(--background)]">
                            {purgeCandidates.map((res) => (
                                <div key={`${res.type}:${res.id}`} className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md hover:bg-[var(--muted)]/10">
                                    <div className="min-w-0">
                                        <p className="text-sm font-mono font-semibold truncate text-[var(--foreground)]">{res.name}</p>
                                        {res.orphanReason && (
                                            <p className="text-sm text-[var(--muted-foreground)] truncate">{res.orphanReason}</p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <span className="text-sm text-[var(--muted-foreground)] px-1 bg-[var(--muted)]/20 rounded">{res.type.replace(/-/g, ' ')}</span>
                                        <span className="text-sm text-[var(--muted-foreground)]">{res.region}</span>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm text-[var(--muted-foreground)]">
                                Type {PURGE_CONFIRM_PHRASE} to confirm
                            </Label>
                            <Input
                                value={purgeConfirmText}
                                onChange={(e) => setPurgeConfirmText(e.target.value)}
                                placeholder={PURGE_CONFIRM_PHRASE}
                                autoComplete="off"
                                className="font-mono"
                            />
                        </div>
                    </div>
                }
            />

            <ConfirmationModal
                isOpen={!!isScaling}
                onClose={() => setIsScaling(null)}
                onConfirm={handleScale}
                title="Change the size"
                description={
                    <div className="space-y-4">
                        <p className="text-sm font-semibold">
                            Adjust the resource allocation for <strong>{isScaling?.name}</strong>. This update will trigger a GCP operation and the instance status will show as provisioning while the scaling is in progress.
                        </p>

                        {isScaling?.type.includes('cloud-sql') ? (
                            <div className="space-y-2">
                                <Label className="text-sm text-[var(--muted-foreground)]">Machine size</Label>
                                <NativeSelect
                                    value={scaleTier}
                                    onChange={(e) => setScaleTier(e.target.value)}
                                >
                                    <option value="db-f1-micro">Shared CPU (db-f1-micro) - Free Tier</option>
                                    <option value="db-g1-small">Shared CPU (db-g1-small)</option>
                                    <option value="db-custom-1-3840">1 vCPU, 3.75 GB RAM</option>
                                    <option value="db-custom-2-7680">2 vCPU, 7.5 GB RAM</option>
                                    <option value="db-custom-4-15360">4 vCPU, 15 GB RAM</option>
                                </NativeSelect>
                            </div>
                        ) : isScaling?.type === 'memorystore-redis' ? (
                            <div className="space-y-2">
                                <Label className="text-sm text-[var(--muted-foreground)]">Memory in GB</Label>
                                <div className="flex items-center gap-4">
                                    <input
                                        type="range"
                                        min="1"
                                        max="10"
                                        step="1"
                                        value={scaleSizeGb}
                                        onChange={(e) => setScaleSizeGb(parseInt(e.target.value))}
                                        className="flex-1 accent-[var(--primary)]"
                                    />
                                    <span className="text-sm font-mono font-semibold w-12 text-center">{scaleSizeGb} GB</span>
                                </div>
                            </div>
                        ) : null}
                    </div>
                }
                confirmText="Change the size"
                loading={isSubmitting}
            />

            <ConfirmationModal
                isOpen={!!isFinalizingCutover}
                onClose={() => setIsFinalizingCutover(null)}
                onConfirm={handleCutover}
                title="Switch to the new database"
                description={
                    <div className="space-y-4">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-start gap-3">
                            <Zap className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" />
                            <div className="space-y-1">
                                <p className="text-sm font-semibold text-[var(--primary)]">What changes</p>
                                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                    You are about to perform a workspace-wide cutover to <strong>{isFinalizingCutover?.name}</strong>.
                                </p>
                            </div>
                        </div>

                        <p className="text-sm font-semibold">
                            Every project in this workspace that uses the old database gets the address of the new one.
                        </p>

                        <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                            <div className="space-y-0.5">
                                <Label className="text-sm font-semibold">Check it first</Label>
                                <p className="text-sm text-[var(--muted-foreground)]">See if the app can reach the new database</p>
                            </div>
                            <input
                                type="checkbox"
                                checked={cutoverValidate}
                                onChange={(e) => setCutoverValidate(e.target.checked)}
                                className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                            />
                        </div>

                        <div className="p-3 bg-[var(--error)]/5 border border-[var(--error)]/20 rounded-[20px] flex items-start gap-2">
                            <AlertCircle className="w-3.5 h-3.5 text-[var(--error)] shrink-0 mt-0.5" />
                            <p className="text-sm font-medium text-[var(--error)] leading-relaxed">
                                Make sure your app works with the new Cloud SQL database. The old one is disconnected.
                            </p>
                        </div>
                    </div>
                }
                confirmText="Switch over"
                loading={isSubmitting}
            />

            <ConfirmationModal
                isOpen={!!isManagingAutoPilot}
                onClose={() => setIsManagingAutoPilot(null)}
                onConfirm={handleUpdateAutoPilot}
                title="Resize by itself"
                size="md"
                description={
                    <div className="space-y-6">
                        <div className="flex items-center justify-between p-4 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                            <div className="space-y-0.5">
                                <Label className="text-sm font-semibold">Resize by itself</Label>
                                <p className="text-sm text-[var(--muted-foreground)]">Picks a bigger or smaller machine as it is needed</p>
                            </div>
                            <input
                                type="checkbox"
                                checked={autoPilotEnabled}
                                onChange={(e) => setAutoPilotEnabled(e.target.checked)}
                                className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                            />
                        </div>

                        <div className={cn("space-y-6 transition-opacity", !autoPilotEnabled && "opacity-40 pointer-events-none")}>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Smallest size</Label>
                                    {isManagingAutoPilot?.type.includes('cloud-sql') ? (
                                        <NativeSelect
                                            value={autoPilotMinTier}
                                            onChange={(e) => setAutoPilotMinTier(e.target.value)}
                                            className="h-8 text-sm font-semibold"
                                        >
                                            <option value="">Not set</option>
                                            <option value="db-f1-micro">db-f1-micro</option>
                                            <option value="db-g1-small">db-g1-small</option>
                                            <option value="db-custom-1-3840">1 vCPU, 3.75 GB</option>
                                        </NativeSelect>
                                    ) : isManagingAutoPilot?.type === 'memorystore-redis' ? (
                                        <NativeSelect
                                            value={autoPilotMinTier}
                                            onChange={(e) => setAutoPilotMinTier(e.target.value)}
                                            className="h-8 text-sm font-semibold"
                                        >
                                            <option value="">Not set</option>
                                            <option value="1GB">1 GB</option>
                                            <option value="2GB">2 GB</option>
                                            <option value="4GB">4 GB</option>
                                        </NativeSelect>
                                    ) : (
                                        <NativeSelect
                                            value={autoPilotMinTier}
                                            onChange={(e) => setAutoPilotMinTier(e.target.value)}
                                            className="h-8 text-sm font-semibold"
                                        >
                                            <option value="">Not set</option>
                                            <option value="FREE">Free</option>
                                            <option value="LAUNCH">Launch</option>
                                            <option value="PRO">Pro</option>
                                        </NativeSelect>
                                    )}
                                </div>
                                <div className="space-y-2">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Largest size</Label>
                                    {isManagingAutoPilot?.type.includes('cloud-sql') ? (
                                        <NativeSelect
                                            value={autoPilotMaxTier}
                                            onChange={(e) => setAutoPilotMaxTier(e.target.value)}
                                            className="h-8 text-sm font-semibold"
                                        >
                                            <option value="">Not set</option>
                                            <option value="db-custom-2-7680">2 vCPU, 7.5 GB</option>
                                            <option value="db-custom-4-15360">4 vCPU, 15 GB</option>
                                            <option value="db-custom-8-30720">8 vCPU, 30 GB</option>
                                        </NativeSelect>
                                    ) : isManagingAutoPilot?.type === 'memorystore-redis' ? (
                                        <NativeSelect
                                            value={autoPilotMaxTier}
                                            onChange={(e) => setAutoPilotMaxTier(e.target.value)}
                                            className="h-8 text-sm font-semibold"
                                        >
                                            <option value="">Not set</option>
                                            <option value="5GB">5 GB</option>
                                            <option value="10GB">10 GB</option>
                                            <option value="20GB">20 GB</option>
                                        </NativeSelect>
                                    ) : (
                                        <NativeSelect
                                            value={autoPilotMaxTier}
                                            onChange={(e) => setAutoPilotMaxTier(e.target.value)}
                                            className="h-8 text-sm font-semibold"
                                        >
                                            <option value="">Not set</option>
                                            <option value="LAUNCH">Launch</option>
                                            <option value="PRO">Pro</option>
                                            <option value="SCALE">Scale</option>
                                        </NativeSelect>
                                    )}
                                </div>
                            </div>

                            <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Processor use to aim for</Label>
                                    <span className="text-sm font-mono font-semibold text-[var(--primary)]">{autoPilotTargetCpu}%</span>
                                </div>
                                <input
                                    type="range"
                                    min="30"
                                    max="90"
                                    step="5"
                                    value={autoPilotTargetCpu}
                                    onChange={(e) => setAutoPilotTargetCpu(parseInt(e.target.value))}
                                    className="w-full accent-[var(--primary)]"
                                />
                            </div>

                            <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Memory use to aim for</Label>
                                    <span className="text-sm font-mono font-semibold text-[var(--success)]">{autoPilotTargetMemory}%</span>
                                </div>
                                <input
                                    type="range"
                                    min="30"
                                    max="90"
                                    step="5"
                                    value={autoPilotTargetMemory}
                                    onChange={(e) => setAutoPilotTargetMemory(parseInt(e.target.value))}
                                    className="w-full accent-[var(--success)]"
                                />
                            </div>
                        </div>

                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-start gap-3">
                            <Activity className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                Deployify checks every 6 hours and only changes the size between the two limits you set.
                            </p>
                        </div>

                        {isManagingAutoPilot?.type.includes('cloud-sql') && (
                            <div className="pt-4 border-t border-[var(--border)] space-y-4">
                                <div className="flex items-center justify-between p-4 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                    <div className="space-y-0.5">
                                        <Label className="text-sm font-semibold">Maintenance at quiet hours</Label>
                                        <p className="text-sm text-[var(--muted-foreground)]">Google updates the database when fewest people use it</p>
                                    </div>
                                    <input
                                        type="checkbox"
                                        checked={autoMaintenanceEnabled}
                                        onChange={(e) => setAutoMaintenanceEnabled(e.target.checked)}
                                        className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                    />
                                </div>
                                <div className="p-4 bg-[var(--info)]/5 border border-[var(--info)]/20 rounded-[20px] flex items-start gap-3">
                                    <HistoryIcon className="w-4 h-4 text-[var(--info)] shrink-0 mt-0.5" />
                                    <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                        Deployify looks at the last 7 days, finds the quietest hour and sets it in Cloud SQL.
                                    </p>
                                </div>
                            </div>
                        )}
                    </div>
                }
                confirmText="Save"
                loading={isSubmitting}
            />

            <ConfirmationModal
                isOpen={!!isManagingBackups}
                onClose={() => setIsManagingBackups(null)}
                title="Backups"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-xl space-y-4">
                            <div className="flex items-center justify-between border-b border-[var(--primary)]/10 pb-3 mb-3">
                                <Label className="text-sm font-semibold text-[var(--primary)]">How long to keep them</Label>
                                <Button
                                    onClick={handleUpdateBackupPolicy}
                                    disabled={isSubmitting}
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 px-2 text-sm font-semibold text-[var(--primary)] hover:bg-[var(--primary)]/10"
                                >
                                    Save
                                </Button>
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Backups to keep</Label>
                                    <div className="flex items-center gap-3">
                                        <input
                                            type="range"
                                            min="1"
                                            max="365"
                                            value={backupRetentionDays}
                                            onChange={(e) => setBackupRetentionDays(parseInt(e.target.value))}
                                            className="flex-1 accent-[var(--primary)] h-1"
                                        />
                                        <span className="text-sm font-mono font-semibold w-12 text-right">{backupRetentionDays} Days</span>
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Logs for going back in time</Label>
                                    <div className="flex items-center gap-3">
                                        <input
                                            type="range"
                                            min="1"
                                            max="7"
                                            value={transactionLogRetentionDays}
                                            onChange={(e) => setTransactionLogRetentionDays(parseInt(e.target.value))}
                                            className="flex-1 accent-[var(--primary)] h-1"
                                        />
                                        <span className="text-sm font-mono font-semibold w-12 text-right">{transactionLogRetentionDays} Days</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-xl space-y-4">
                            <Label className="text-sm font-semibold text-[var(--primary)]">Take a backup now</Label>
                            <div className="flex gap-2">
                                <Input
                                    value={backupDescription}
                                    onChange={(e) => setBackupDescription(e.target.value)}
                                    placeholder="What it is for"
                                    className="h-9 text-sm font-semibold placeholder:text-sm font-semibold"
                                />
                                <Button
                                    onClick={handleCreateBackup}
                                    disabled={isSubmitting}
                                    className="h-9 px-4 text-sm font-semibold bg-[var(--primary)]"
                                >
                                    {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5 mr-1.5" />}
                                    Create
                                </Button>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <div className="flex items-center justify-between">
                                <Label className="text-sm text-[var(--muted-foreground)]">Your backups</Label>
                                {!!isManagingBackups?.metadata?.pitrEnabled && (
                                    <span className="text-sm font-semibold text-[var(--primary)] flex items-center gap-1">
                                        <HistoryIcon className="w-3 h-3" />
                                        PITR active
                                    </span>
                                )}
                            </div>

                            {!!isManagingBackups?.metadata?.pitrEnabled && (
                                <div className="p-3 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-xl space-y-3 mb-4">
                                    <div className="flex items-center gap-2">
                                        <Zap className="w-3.5 h-3.5 text-[var(--primary)]" />
                                        <Label className="text-sm font-semibold text-[var(--primary)]">Go back to a moment</Label>
                                    </div>
                                    <div className="flex gap-2">
                                        <Input
                                            type="datetime-local"
                                            value={pitrTimestamp}
                                            onChange={(e) => setPitrTimestamp(e.target.value)}
                                            className="h-8 text-sm font-semibold"
                                        />
                                        <Button
                                            onClick={() => {
                                                try {
                                                    const timestamp = new Date(pitrTimestamp).toISOString();
                                                    handleRestoreBackup('pitr', timestamp);
                                                } catch {
                                                    toast.error('Invalid timestamp provided');
                                                }
                                            }}
                                            disabled={isSubmitting || !pitrTimestamp}
                                            className="h-8 px-3 text-sm font-semibold bg-[var(--primary)]"
                                        >
                                            Restore
                                        </Button>
                                    </div>
                                    <p className="text-sm text-[var(--muted-foreground)]/60">
                                        Bring the database back to any second of the last 7 days.
                                    </p>
                                </div>
                            )}

                            <div className="max-h-60 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                                {isLoadingBackups ? (
                                    <div className="py-8 flex flex-col items-center justify-center gap-2">
                                        <Loader2 className="w-6 h-6 animate-spin text-[var(--primary)]" />
                                        <span className="text-sm text-[var(--muted-foreground)]">Loading backups</span>
                                    </div>
                                ) : backups.length === 0 ? (
                                    <div className="py-8 text-center border border-dashed border-[var(--border)] rounded-xl bg-[var(--muted)]/5 text-sm font-semibold">
                                        <span className="text-sm text-[var(--muted-foreground)]/50">No backups yet</span>
                                    </div>
                                ) : (
                                    backups.map(b => (
                                        <div key={b.id} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] flex items-center justify-between group">
                                            <div className="space-y-1">
                                                <div className="flex items-center gap-2">
                                                    <span className={cn(
                                                        "text-sm font-semibold px-1.5 py-0.5 rounded",
                                                        b.status === 'SUCCESSFUL' ? "bg-[var(--success)]/10 text-[var(--success)]" : "bg-[var(--error)]/10 text-[var(--error)]"
                                                    )}>
                                                        {b.status}
                                                    </span>
                                                    <span className="text-sm font-mono font-semibold">{b.id}</span>
                                                </div>
                                                <p className="text-sm font-semibold text-[var(--foreground)]">{b.description || 'Automated backup'}</p>
                                                <p className="text-sm text-[var(--muted-foreground)]/60">{new Date(b.startTime).toLocaleString()}</p>
                                            </div>
                                            {b.status === 'SUCCESSFUL' && (
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => handleRestoreBackup(b.id)}
                                                    disabled={isSubmitting}
                                                    className="h-7 text-sm font-semibold border-[var(--primary)]/20 text-[var(--primary)] hover:bg-[var(--primary)]/10 opacity-0 group-hover:opacity-100 transition-opacity"
                                                >
                                                    Restore
                                                </Button>
                                            )}
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingMigrations}
                onClose={() => {
                    setIsManagingMigrations(null);
                    setPreviewMigration(null);
                }}
                title="Migrations"
                size="lg"
                description={
                    <div className="space-y-6">
                        {isManagingMigrations && activeMigrations[isManagingMigrations.id] ? (
                            <div className="space-y-4 animate-in fade-in slide-in-from-top-2">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-3">
                                        <div className={cn(
                                            "w-2 h-2 rounded-full animate-pulse",
                                            activeMigrations[isManagingMigrations.id].status === 'SUCCESS' ? "bg-[var(--success)]" :
                                            activeMigrations[isManagingMigrations.id].status === 'FAILURE' ? "bg-[var(--error)]" :
                                            "bg-[var(--primary)]"
                                        )} />
                                        <span className="text-sm font-semibold">
                                            Migration Status: {activeMigrations[isManagingMigrations.id].status}
                                        </span>
                                    </div>
                                    {(activeMigrations[isManagingMigrations.id].status === 'QUEUED' || activeMigrations[isManagingMigrations.id].status === 'WORKING') && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--primary)]" />}
                                </div>

                                <div className="p-4 bg-[var(--card)] border border-[var(--border)] rounded-[20px] font-mono text-sm font-semibold overflow-hidden">
                                    <div className="flex items-center justify-between mb-2 pb-2 border-b border-[var(--border)]">
                                        <span className="text-[var(--muted-foreground)]">Output</span>
                                        <span className="text-[var(--primary)]">{activeMigrations[isManagingMigrations.id].operationName?.split('/').pop()?.substring(0, 8)}</span>
                                    </div>
                                    <div className="max-h-60 overflow-y-auto custom-scrollbar space-y-1">
                                        {(activeMigrations[isManagingMigrations.id].logs || '').split('\n').map((line, i) => (
                                            <div key={i} className="whitespace-pre-wrap break-all leading-relaxed">
                                                <span className="text-[var(--muted-foreground)] mr-2 opacity-30">{(i + 1).toString().padStart(3, '0')}</span>
                                                <span className={cn(
                                                    line.toLowerCase().includes('error') ? "text-[var(--error)]" :
                                                    line.toLowerCase().includes('success') ? "text-[var(--success)]" :
                                                    "text-[var(--foreground)]/80"
                                                )}>{line}</span>
                                            </div>
                                        ))}
                                        {(activeMigrations[isManagingMigrations.id].status === 'QUEUED' || activeMigrations[isManagingMigrations.id].status === 'WORKING') && (
                                            <div className="flex items-center gap-2 text-[var(--primary)] animate-pulse mt-2">
                                                <span className="w-1.5 h-1.5 bg-[var(--primary)] rounded-full" />
                                                <span>Waiting for output</span>
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {activeMigrations[isManagingMigrations.id].error && (
                                    <div className="p-3 bg-[var(--error)]/10 border border-[var(--error)]/20 rounded-[20px] flex items-start gap-2">
                                        <AlertCircle className="w-4 h-4 text-[var(--error)] shrink-0 mt-0.5" />
                                        <p className="text-sm font-semibold text-[var(--error)]">{activeMigrations[isManagingMigrations.id].error}</p>
                                    </div>
                                )}

                                {(activeMigrations[isManagingMigrations.id].status === 'SUCCESS' || activeMigrations[isManagingMigrations.id].status === 'FAILURE') && (
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => clearMigrationStatus(isManagingMigrations.id)}
                                        className="w-full text-sm font-semibold"
                                    >
                                        Run another
                                    </Button>
                                )}
                            </div>
                        ) : (
                            <div className="p-4 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-xl space-y-4 animate-in fade-in">
                                <Label className="text-sm font-semibold text-[var(--primary)]">Run a migration</Label>
                                <div className="flex gap-2">
                                    <Input
                                        value={migrationCommand}
                                        onChange={(e) => setMigrationCommand(e.target.value)}
                                        placeholder="prisma migrate deploy"
                                        className="h-9 text-sm font-mono font-semibold placeholder:text-sm font-semibold"
                                    />
                                    <Button
                                        onClick={handleRunMigration}
                                        disabled={isLoading}
                                        className="h-9 px-4 text-sm font-semibold bg-[var(--primary)]"
                                    >
                                        Run
                                    </Button>
                                </div>
                                <div className="pt-2 border-t border-[var(--border)]">
                                    <Label className="text-sm font-semibold text-[var(--error)]">Undo a migration</Label>
                                    <div className="flex gap-2 mt-2">
                                        <Input
                                            value={rollbackCommand}
                                            onChange={(e) => setRollbackCommand(e.target.value)}
                                            placeholder="prisma migrate resolve --rolled-back"
                                            className="h-9 text-sm font-mono font-semibold placeholder:text-sm font-semibold border-[var(--error)]/30"
                                        />
                                        <Button
                                            onClick={handleRunRollback}
                                            disabled={isLoading}
                                            variant="outline"
                                            className="h-9 px-4 text-sm font-semibold border-[var(--error)]/30 text-[var(--error)] hover:bg-[var(--error)]/10"
                                        >
                                            Rollback
                                        </Button>
                                    </div>
                                </div>
                                <p className="text-sm text-[var(--muted-foreground)]">
                                    Undoing a migration can lose data. It depends on the command, so take a backup first.
                                </p>
                            </div>
                        )}

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)]">Already run</Label>
                            <div className="max-h-60 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                                {isLoadingMigrations ? (
                                    <div className="py-8 flex flex-col items-center justify-center gap-2">
                                        <Loader2 className="w-6 h-6 animate-spin text-[var(--primary)]" />
                                        <span className="text-sm text-[var(--muted-foreground)]">Loading migrations</span>
                                    </div>
                                ) : migrations.length === 0 ? (
                                    <div className="py-8 text-center border border-dashed border-[var(--border)] rounded-xl bg-[var(--muted)]/5 text-sm font-semibold">
                                        <span className="text-sm text-[var(--muted-foreground)]/50">No migrations yet</span>
                                    </div>
                                ) : (
                                    migrations.map(m => (
                                        <div key={m.id} className="space-y-3">
                                            <div className={cn(
                                                "p-3 border rounded-xl flex items-center justify-between group transition-all",
                                                m.status === 'PENDING' ? "border-dashed border-[var(--primary)]/40 bg-[var(--primary)]/5" : "border-[var(--border)] bg-[var(--background)]"
                                            )}>
                                                <div className="space-y-1">
                                                    <div className="flex items-center gap-2">
                                                        <span className={cn(
                                                            "text-sm font-semibold px-1.5 py-0.5 rounded",
                                                            m.status === 'SUCCESS' ? "bg-[var(--success)]/10 text-[var(--success)]" :
                                                            m.status === 'PENDING' ? "bg-[var(--primary)]/10 text-[var(--primary)]" :
                                                            "bg-[var(--error)]/10 text-[var(--error)]"
                                                        )}>
                                                            {m.status}
                                                        </span>
                                                        {m.drifted && (
                                                            <span className="text-sm font-semibold px-1.5 py-0.5 rounded bg-[var(--error)]/20 text-[var(--error)] animate-pulse border border-[var(--error)]/30">
                                                                Drifted
                                                            </span>
                                                        )}
                                                        <span className="text-sm font-mono font-semibold text-[var(--muted-foreground)]">{m.provider}</span>
                                                        {m.performanceImpact !== undefined && (
                                                            <span className={cn(
                                                                "text-sm font-semibold px-1.5 py-0.5 rounded border flex items-center gap-1",
                                                                m.regressionSeverity === 'high' ? "bg-[var(--error)]/10 text-[var(--error)] border-[var(--error)]/20" :
                                                                m.regressionSeverity === 'medium' ? "bg-[var(--warning)]/10 text-[var(--warning)] border-[var(--warning)]/20" :
                                                                "bg-[var(--success)]/10 text-[var(--success)] border-[var(--success)]/20"
                                                            )}>
                                                                <TrendingUp className="w-2.5 h-2.5" />
                                                                {m.performanceImpact > 0 ? `+${m.performanceImpact}%` : `${m.performanceImpact}%`} Impact
                                                            </span>
                                                        )}
                                                    </div>
                                                    <p className="text-sm font-semibold text-[var(--foreground)] truncate max-w-[280px]" title={m.name}>{m.name}</p>
                                                    <p className="text-sm text-[var(--muted-foreground)]/60">
                                                        {m.appliedAt ? new Date(m.appliedAt).toLocaleString() : 'Not applied yet'}
                                                    </p>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={() => handlePreviewSQL(m)}
                                                        disabled={isFetchingPreview === m.id}
                                                        className={cn(
                                                            "h-8 px-2 text-sm font-semibold transition-colors",
                                                            previewMigration?.name === m.name ? "text-[var(--primary)] bg-[var(--primary)]/10" : "text-[var(--muted-foreground)] hover:text-[var(--primary)]"
                                                        )}
                                                    >
                                                        {isFetchingPreview === m.id ? (
                                                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                        ) : (
                                                            <>
                                                                <Eye className="w-3.5 h-3.5 mr-1.5" />
                                                                Preview
                                                                {previewMigration?.name === m.name ? <ChevronUp className="w-3 h-3 ml-1" /> : <ChevronDown className="w-3 h-3 ml-1" />}
                                                            </>
                                                        )}
                                                    </Button>
                                                </div>
                                            </div>
                                            {previewMigration?.name === m.name && (
                                                <div className="p-4 bg-[var(--card)] border border-[var(--primary)]/20 rounded-[20px] font-mono text-sm font-semibold animate-in slide-in-from-top-2 fade-in">
                                                    <div className="flex items-center justify-between mb-2 pb-2 border-b border-[var(--border)]">
                                                        <span className="text-[var(--muted-foreground)]">Migration Source: {m.name}</span>
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            className="h-5 w-5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                                            onClick={() => {
                                                                navigator.clipboard.writeText(previewMigration.content);
                                                                toast.success('SQL copied to clipboard');
                                                            }}
                                                            title="Copy to clipboard"
                                                        >
                                                            <Copy className="w-3 h-3" />
                                                        </Button>
                                                    </div>
                                                    <div className="max-h-40 overflow-y-auto custom-scrollbar">
                                                        <pre className="whitespace-pre-wrap break-all text-[var(--foreground)]/80 leading-relaxed">
                                                            {previewMigration.content}
                                                        </pre>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingAlerts}
                onClose={() => setIsManagingAlerts(null)}
                onConfirm={handleUpdateAlerts}
                title="Alerts"
                size="md"
                description={
                    <div className="space-y-6">
                        <div className="flex items-center justify-between p-4 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                            <div className="space-y-0.5">
                                <Label className="text-sm font-semibold">Warn me</Label>
                                <p className="text-sm text-[var(--muted-foreground)]">When the database goes over one of these limits</p>
                            </div>
                            <input
                                type="checkbox"
                                checked={alertsEnabled}
                                onChange={(e) => setAlertsEnabled(e.target.checked)}
                                className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                            />
                        </div>

                        <div className={cn("space-y-6 transition-opacity", !alertsEnabled && "opacity-40 pointer-events-none")}>
                            <div className="flex items-center justify-between p-4 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                <div className="space-y-0.5">
                                    <Label className="text-sm font-semibold">By email too</Label>
                                    <p className="text-sm text-[var(--muted-foreground)]">Goes to the email address of your account</p>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={alertEmailEnabled}
                                    onChange={(e) => setAlertEmailEnabled(e.target.checked)}
                                    className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                />
                            </div>

                            <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Processor</Label>
                                    <span className="text-sm font-mono font-semibold text-[var(--primary)]">{alertCpu}%</span>
                                </div>
                                <input
                                    type="range"
                                    min="1"
                                    max="100"
                                    value={alertCpu}
                                    onChange={(e) => setAlertCpu(parseInt(e.target.value))}
                                    className="w-full accent-[var(--primary)]"
                                />
                            </div>

                            <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Memory</Label>
                                    <span className="text-sm font-mono font-semibold text-[var(--success)]">{alertMemory}%</span>
                                </div>
                                <input
                                    type="range"
                                    min="1"
                                    max="100"
                                    value={alertMemory}
                                    onChange={(e) => setAlertMemory(parseInt(e.target.value))}
                                    className="w-full accent-[var(--success)]"
                                />
                            </div>

                            {isManagingAlerts?.type.includes('cloud-sql') && (
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <Label className="text-sm text-[var(--muted-foreground)]">Disk</Label>
                                        <span className="text-sm font-mono font-semibold text-[var(--warning)]">{alertDisk}%</span>
                                    </div>
                                    <input
                                        type="range"
                                        min="1"
                                        max="100"
                                        value={alertDisk}
                                        onChange={(e) => setAlertDisk(parseInt(e.target.value))}
                                        className="w-full accent-[var(--warning)]"
                                    />
                                </div>
                            )}
                        </div>

                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-start gap-3">
                            <Activity className="w-4 h-4 text-[var(--primary)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                The limits are checked at each sync. A warning also shows next to the database.
                            </p>
                        </div>
                    </div>
                }
                confirmText="Save"
                loading={isSubmitting}
            />

            <ConfirmationModal
                isOpen={!!isShowingGuide}
                onClose={() => setIsShowingGuide(null)}
                title="Use it in your code"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center gap-2">
                                <ShieldCheck className="w-4 h-4 text-[var(--primary)]" />
                                <span className="text-sm font-semibold text-[var(--primary)]">Nothing to set up</span>
                            </div>
                            <p className="text-sm font-semibold">
                                This connector is automatically injected into your Cloud Run containers. You don&apos;t need to manually manage secrets or environment variables.
                            </p>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)]">Environment variable</Label>
                            <div className="p-3 bg-[var(--card)] border border-[var(--border)] rounded-[20px] font-mono text-sm font-semibold flex items-center justify-between">
                                <span className="text-[var(--primary)]">
                                    {isShowingGuide ? getStorageEnvKey(isShowingGuide) : 'DATABASE_URL'}
                                </span>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                    onClick={() => {
                                        if (!isShowingGuide) return;
                                        const key = getStorageEnvKey(isShowingGuide);
                                        navigator.clipboard.writeText(key);
                                        toast.success('Key copied to clipboard');
                                    }}
                                >
                                    <Copy className="w-3 h-3" />
                                </Button>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)]">Node.js</Label>
                            <div className="p-3 bg-[var(--card)] border border-[var(--border)] rounded-[20px] font-mono text-sm font-semibold">
                                <code className="text-[var(--foreground)]/80">
                                    const connectionString = process.env.{isShowingGuide ? getStorageEnvKey(isShowingGuide) : 'DATABASE_URL'};
                                </code>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)]">Python</Label>
                            <div className="p-3 bg-[var(--card)] border border-[var(--border)] rounded-[20px] font-mono text-sm font-semibold">
                                <code className="text-[var(--foreground)]/80">
                                    import os<br />
                                    conn_str = os.environ.get(&apos;{isShowingGuide ? getStorageEnvKey(isShowingGuide) : 'DATABASE_URL'}&apos;)
                                </code>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)]">Go</Label>
                            <div className="p-3 bg-[var(--card)] border border-[var(--border)] rounded-[20px] font-mono text-sm font-semibold">
                                <code className="text-[var(--foreground)]/80">
                                    import &quot;os&quot;<br />
                                    connStr := os.Getenv(&quot;{isShowingGuide ? getStorageEnvKey(isShowingGuide) : 'DATABASE_URL'}&quot;)
                                </code>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)]">Report query timings (Prisma)</Label>
                            <div className="p-3 bg-[var(--card)] border border-[var(--border)] rounded-[20px] font-mono text-sm font-semibold">
                                <code className="text-[var(--foreground)]/80">
                                    prisma.$use(async (params, next) =&gt; &#123;<br />
                                    &nbsp;&nbsp;const start = Date.now();<br />
                                    &nbsp;&nbsp;const result = await next(params);<br />
                                    &nbsp;&nbsp;fetch(&apos;/api/projects/{projectId}/storage/{isShowingGuide?.id}/telemetry&apos;, &#123;<br />
                                    &nbsp;&nbsp;&nbsp;&nbsp;method: &apos;POST&apos;,<br />
                                    &nbsp;&nbsp;&nbsp;&nbsp;body: JSON.stringify(&#123; queryHash: params.model, durationMs: Date.now() - start, success: true &#125;)<br />
                                    &nbsp;&nbsp;&#125;);<br />
                                    &nbsp;&nbsp;return result;<br />
                                    &#125;)
                                </code>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)]">Region</Label>
                            <div className="flex items-center gap-2 px-1">
                                <Server className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
                                <span className="text-sm font-semibold">{(isShowingGuide?.metadata?.region as string) || projectRegion || 'Automatic'}</span>
                            </div>
                        </div>

                        {egressIps && (
                            <div className="space-y-4 pt-4 border-t border-[var(--border)]">
                                <div className="flex items-center gap-2">
                                    <Network className="w-4 h-4 text-[var(--primary)]" />
                                    <span className="text-sm font-semibold text-[var(--primary)]">Addresses to allow</span>
                                </div>
                                <p className="text-sm text-[var(--muted-foreground)]">
                                    If your external provider (like Supabase or MongoDB) uses a firewall, add these GCP regional egress ranges for <span className="text-[var(--primary)]">{egressIps.region}</span>:
                                </p>
                                <div className="space-y-2">
                                    {egressIps.ips.map(ip => (
                                        <div key={ip} className="p-2 bg-[var(--card)] border border-[var(--border)] rounded-[20px] font-mono text-sm font-semibold flex items-center justify-between group">
                                            <span className="text-[var(--foreground)]/80">{ip}</span>
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                className="h-5 w-5 text-[var(--muted-foreground)] hover:text-[var(--foreground)] opacity-0 group-hover:opacity-100 transition-opacity"
                                                onClick={() => {
                                                    navigator.clipboard.writeText(ip);
                                                    toast.success('IP Range copied');
                                                }}
                                            >
                                                <Copy className="w-3 h-3" />
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                                {egressIps.isFallback && (
                                    <p className="text-sm font-semibold text-[var(--warning)] flex items-center gap-1.5">
                                        <AlertTriangle className="w-3.5 h-3.5" />
                                        General ranges are shown. Check the region.
                                    </p>
                                )}
                            </div>
                        )}
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isTroubleshooting}
                onClose={() => {
                    setIsTroubleshooting(null);
                    setDiagnosticResult(null);
                }}
                title="Fix a connection problem"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <Activity className="w-4 h-4 text-[var(--primary)]" />
                                    <span className="text-sm font-semibold text-[var(--primary)]">Find the cause</span>
                                </div>
                                {!isDiagnosing && !diagnosticResult && (
                                    <Button
                                        onClick={handleDiagnose}
                                        className="h-8 text-sm font-semibold bg-[var(--primary)]"
                                    >
                                        Run Diagnostics
                                    </Button>
                                )}
                            </div>
                            <p className="text-sm font-semibold">
                                Checks the password, the address, the network and the permissions, one after the other.
                            </p>
                        </div>

                        {isDiagnosing && (
                            <div className="py-8 flex flex-col items-center justify-center gap-4 animate-in fade-in text-sm font-semibold">
                                <Loader2 className="w-8 h-8 animate-spin text-[var(--primary)]" />
                                <div className="text-center">
                                    <p className="text-sm font-medium text-[var(--primary)] animate-pulse">Checking</p>
                                    <p className="text-sm text-[var(--muted-foreground)] mt-1">This takes a few seconds</p>
                                </div>
                            </div>
                        )}

                        {diagnosticResult && (
                            <div className="space-y-4 animate-in slide-in-from-top-2">
                                <div className="space-y-2">
                                    {diagnosticResult.steps.map((step, i) => (
                                        <div key={i} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] space-y-2">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    {step.status === 'success' ? (
                                                        <CheckCircle2 className="w-4 h-4 text-[var(--success)]" />
                                                    ) : step.status === 'failure' ? (
                                                        <AlertCircle className="w-4 h-4 text-[var(--error)]" />
                                                    ) : (
                                                        <Loader2 className="w-4 h-4 text-[var(--primary)] animate-spin" />
                                                    )}
                                                    <span className="text-sm font-semibold">{step.name}</span>
                                                </div>
                                                {step.latency !== undefined && (
                                                    <span className="text-sm font-mono font-semibold text-[var(--muted-foreground)]">{step.latency}ms</span>
                                                )}
                                            </div>
                                            {step.error && (
                                                <div className="p-2 bg-[var(--error)]/5 rounded border border-[var(--error)]/10">
                                                    <p className="text-sm font-semibold text-[var(--error)]">{step.error}</p>
                                                </div>
                                            )}
                                            {step.recommendation && (
                                                <div className={cn(
                                                    "p-2 rounded border flex items-start gap-2",
                                                    step.status === 'failure' ? "bg-[var(--error)]/5 border-[var(--error)]/20" : "bg-[var(--primary)]/5 border-[var(--primary)]/10"
                                                )}>
                                                    {step.status === 'failure' ? (
                                                        <ShieldAlert className="w-3.5 h-3.5 text-[var(--error)] shrink-0 mt-0.5" />
                                                    ) : (
                                                        <Search className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
                                                    )}
                                                    <div className="space-y-1">
                                                        <p className={cn(
                                                            "text-sm font-medium leading-relaxed",
                                                            step.status === 'failure' ? "text-[var(--error)]" : "text-[var(--muted-foreground)]"
                                                        )}>
                                                            <span className="opacity-60">{step.status === 'failure' ? 'Remediation:' : 'Recommendation:'}</span> {step.recommendation}
                                                        </p>
                                                        {step.name.includes('IAM') && step.status === 'failure' && (
                                                            <div className="pt-1 flex flex-wrap gap-1">
                                                                {['roles/secretmanager.secretAccessor', 'roles/cloudsql.client', 'roles/cloudsql.instanceUser'].map(role => (
                                                                    <span key={role} className="text-xs px-1 rounded bg-[var(--card)]/50 font-mono border border-[var(--border)]/50">{role}</span>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>

                                <div className="p-4 bg-[var(--muted)]/5 border border-[var(--border)] rounded-[20px] flex items-center justify-between">
                                    <span className="text-sm text-[var(--muted-foreground)]">Time taken</span>
                                    <span className="text-sm font-mono font-semibold">{diagnosticResult.overallLatency}ms</span>
                                </div>

                                {diagnosticResult.steps.some(s => s.name === 'VPC-SC Perimeter Alignment' && s.status === 'success') && (
                                    <div className="p-3 bg-[var(--success)]/5 border border-[var(--success)]/20 rounded-[20px] flex items-center justify-between animate-in slide-in-from-bottom-2">
                                        <div className="flex items-center gap-2">
                                            <ShieldCheck className="w-3.5 h-3.5 text-[var(--success)]" />
                                            <span className="text-sm font-semibold text-[var(--success)]">Private network</span>
                                        </div>
                                        <span className="text-sm font-semibold px-1.5 py-0.5 rounded bg-[var(--success)]/10 text-[var(--success)] border border-[var(--success)]/20">Set up correctly</span>
                                    </div>
                                )}

                                <Button
                                    variant="outline"
                                    onClick={handleDiagnose}
                                    className="w-full text-sm font-semibold"
                                >
                                    Check again
                                </Button>
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-4">
                            <div className="p-3 border border-[var(--border)] rounded-[20px] space-y-1">
                                <div className="flex items-center gap-2">
                                    <ShieldAlert className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
                                    <span className="text-sm text-[var(--muted-foreground)]">Role</span>
                                </div>
                                <p className="text-sm font-semibold truncate">roles/cloudsql.client</p>
                            </div>
                            <div className="p-3 border border-[var(--border)] rounded-[20px] space-y-1">
                                <div className="flex items-center gap-2">
                                    <Network className="w-3.5 h-3.5 text-[var(--muted-foreground)]" />
                                    <span className="text-sm text-[var(--muted-foreground)]">Network</span>
                                </div>
                                <p className="text-sm font-semibold truncate">Direct VPC Egress</p>
                            </div>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!storageToDelete}
                onClose={() => {
                    setStorageToDelete(null);
                    setDeleteResource(false);
                }}
                onConfirm={handleDelete}
                title="Disconnect this database"
                description={
                    <div className="space-y-4">
                        <p>
                            Are you sure you want to delete <strong>{storageToDelete?.name}</strong>? This will remove the automated credential injection from your deployments.
                        </p>
                        {!!storageToDelete?.metadata?.provisioned && (
                            <div className="p-3 rounded-lg bg-[var(--error)]/5 border border-[var(--error)]/20 flex items-center justify-between">
                                <div className="space-y-0.5">
                                    <Label className="text-sm font-semibold text-[var(--error)]">Delete the database itself too</Label>
                                    <p className="text-sm font-medium text-[var(--error)]/60">All data in it is lost for good</p>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={deleteResource}
                                    onChange={(e) => setDeleteResource(e.target.checked)}
                                    className="w-4 h-4 rounded border-[var(--error)]/30 text-[var(--error)] focus:ring-[var(--error)]"
                                />
                            </div>
                        )}
                    </div>
                }
                confirmText={deleteResource ? "Delete Resource & Disconnect" : "Disconnect"}
                variant="destructive"
            />

            <ConfirmationModal
                isOpen={!!isCloningId}
                onClose={() => setIsCloningId(null)}
                onConfirm={async () => {
                    if (isCloningId) {
                        await cloneStorageConfig(projectId, isCloningId, {
                            includeData: cloneWithData,
                            targetProjectId: targetProjectId !== projectId ? targetProjectId : undefined
                        });
                        setIsCloningId(null);
                    }
                }}
                title="Copy to a project"
                description={
                    <div className="space-y-6">
                        <p className="text-sm font-semibold">
                            Adds the same database settings to another project, with its own secret.
                        </p>

                        <div className="space-y-2">
                            <Label className="text-sm text-[var(--muted-foreground)]">Project</Label>
                            <NativeSelect
                                value={targetProjectId}
                                onChange={(e) => setTargetProjectId(e.target.value)}
                                className="h-9 text-sm font-semibold"
                            >
                                <option value={projectId}>This project</option>
                                {allProjects.map(p => (
                                    <option key={p.id} value={p.id}>{p.name} (CROSS-PROJECT)</option>
                                ))}
                            </NativeSelect>
                        </div>

                        {(storageConfigs.find(c => c.id === isCloningId)?.type.includes('cloud-sql') || storageConfigs.find(c => c.id === isCloningId)?.type === 'memorystore-redis' || storageConfigs.find(c => c.id === isCloningId)?.type === 'firestore') && (
                            <div className="flex items-center justify-between p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                <div className="space-y-0.5">
                                    <Label className="text-sm font-semibold">Copy the data too</Label>
                                    <p className="text-sm text-[var(--muted-foreground)]/60">Through Cloud Storage</p>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={cloneWithData}
                                    onChange={(e) => setCloneWithData(e.target.checked)}
                                    className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                />
                            </div>
                        )}

                        <div className="p-3 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-start gap-2">
                            <AlertCircle className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                The settings are copied straight away. With data, the copy is ready once the transfer ends.
                            </p>
                        </div>
                    </div>
                }
                confirmText={targetProjectId !== projectId ? "Duplicate to Project" : "Duplicate Connector"}
            />

            <ConfirmationModal
                isOpen={!!isIngesting}
                onClose={() => setIsIngesting(null)}
                onConfirm={handleIngest}
                title="Move to Google Cloud"
                size="md"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-start gap-3">
                            <Zap className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" />
                            <div className="space-y-1">
                                <p className="text-sm font-semibold text-[var(--primary)]">How it works</p>
                                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                    Migrate your external data from <strong>{isIngesting?.name}</strong> into a fully managed GCP Cloud SQL instance. Deployify will orchestrate the provisioning and iam-based connectivity.
                                </p>
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-sm text-[var(--muted-foreground)]">Name of the new database</Label>
                                <Input
                                    value={ingestTargetName}
                                    onChange={(e) => setIngestTargetName(e.target.value)}
                                    placeholder="native-instance-name"
                                    className="h-8 text-sm font-semibold"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-sm text-[var(--muted-foreground)]">Region</Label>
                                <Input
                                    value={ingestRegion}
                                    onChange={(e) => setIngestRegion(e.target.value)}
                                    placeholder="us-central1"
                                    className="h-8 text-sm font-semibold"
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm text-[var(--muted-foreground)]">Databases to move, separated by commas</Label>
                            <Input
                                value={ingestDatabases}
                                onChange={(e) => setIngestDatabases(e.target.value)}
                                placeholder="app, auth, analytics"
                                className="h-8 text-sm font-semibold"
                            />
                            <p className="text-sm text-[var(--muted-foreground)]/60">
                                They are moved one after the other.
                            </p>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-sm text-[var(--muted-foreground)]">SQL file in Cloud Storage, if you have one</Label>
                            <Input
                                value={ingestStorageUri}
                                onChange={(e) => setIngestStorageUri(e.target.value)}
                                placeholder="gs://my-bucket/dumps/"
                                className="h-8 text-sm font-mono"
                            />
                            <p className="text-sm text-[var(--muted-foreground)]/60">
                                Files with matching names are loaded from there.
                            </p>
                        </div>

                        <div className="p-3 bg-[var(--info)]/5 border border-[var(--info)]/20 rounded-[20px] flex items-start gap-2">
                            <AlertCircle className="w-3.5 h-3.5 text-[var(--info)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                The copy starts once the new database runs. Until then it shows as being set up.
                            </p>
                        </div>
                    </div>
                }
                confirmText="Start the move"
                loading={isSubmitting}
            />

            <ConfirmationModal
                isOpen={!!isShowingTopology}
                onClose={() => setIsShowingTopology(null)}
                title="How the app connects"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--card)] border border-[var(--border)] rounded-[20px] space-y-4">
                            <div className="flex items-center justify-between">
                                <span className="text-sm text-[var(--muted-foreground)]">Route</span>
                                <span className={cn(
                                    "text-xs px-2 py-0.5 rounded-full font-semibold border",
                                    isShowingTopology?.topology?.injectionMethod === 'VPC' ? "bg-[var(--info)]/10 text-[var(--info)] border-[var(--info)]/20" :
                                    isShowingTopology?.topology?.injectionMethod === 'PROXY' ? "bg-[var(--primary)]/10 text-[var(--primary)] border-[var(--primary)]/20" :
                                    isShowingTopology?.topology?.injectionMethod === 'DIRECT' ? "bg-[var(--success)]/10 text-[var(--success)] border-[var(--success)]/20" :
                                    "bg-[var(--muted)]/20 text-[var(--muted-foreground)] border-[var(--border)]"
                                )}>
                                    {isShowingTopology?.topology?.injectionMethod}
                                </span>
                            </div>

                            <div className="relative flex flex-col gap-6 py-2">
                                {isShowingTopology?.topology?.path.map((node, i) => (
                                    <div key={i} className="flex items-center gap-4 group">
                                        <div className="flex flex-col items-center gap-1">
                                            <div className={cn(
                                                "w-6 h-6 rounded-lg flex items-center justify-center border transition-all",
                                                i === 0 ? "bg-[var(--primary)] text-[var(--primary-foreground)] border-[var(--primary)]" :
                                                i === (isShowingTopology?.topology?.path.length || 0) - 1 ? "bg-[var(--success)]/20 text-[var(--success)] border-[var(--success)]/30" :
                                                "bg-[var(--card)] border-[var(--border)]"
                                            )}>
                                                {i === 0 ? <Server className="w-3 h-3" /> :
                                                 i === (isShowingTopology?.topology?.path.length || 0) - 1 ? <Database className="w-3 h-3" /> :
                                                 <ShieldCheck className="w-3 h-3 text-[var(--muted-foreground)]" />}
                                            </div>
                                            {i < (isShowingTopology?.topology?.path.length || 0) - 1 && (
                                                <div className="w-0.5 h-6 bg-[var(--border)] group-hover:bg-[var(--primary)]/30 transition-colors" />
                                            )}
                                        </div>
                                        <div className="flex-1">
                                            <p className="text-sm font-semibold">{node}</p>
                                            <p className="text-sm text-[var(--muted-foreground)] opacity-60">
                                                {i === 0 ? 'Compute' : i === (isShowingTopology?.topology?.path.length || 0) - 1 ? 'Storage' : 'Connection'}
                                            </p>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="p-3 border border-[var(--border)] rounded-[20px] space-y-1">
                                <div className="flex items-center gap-2">
                                    <ShieldCheck className="w-3.5 h-3.5 text-[var(--success)]" />
                                    <span className="text-sm text-[var(--muted-foreground)]">Encryption</span>
                                </div>
                                <p className="text-sm font-semibold">{isShowingTopology?.topology?.isEncrypted ? 'SSL enforced' : 'Plaintext or IAM'}</p>
                            </div>
                            <div className="p-3 border border-[var(--border)] rounded-[20px] space-y-1">
                                <div className="flex items-center gap-2">
                                    <Activity className="w-3.5 h-3.5 text-[var(--info)]" />
                                    <span className="text-sm text-[var(--muted-foreground)]">Verification</span>
                                </div>
                                <p className="text-sm font-medium truncate">
                                    {isShowingTopology?.topology?.lastVerifiedAt ? new Date(isShowingTopology.topology.lastVerifiedAt).toLocaleDateString() : 'Never'}
                                </p>
                            </div>
                        </div>

                        <div className="p-3 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-start gap-2">
                            <Zap className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                Deployify uses <strong>{isShowingTopology?.topology?.injectionMethod}</strong> to securely bridge your {isShowingTopology?.topology?.path[0]} to {isShowingTopology?.topology?.path[isShowingTopology.topology.path.length - 1]}. This path is managed automatically.
                            </p>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isMigratingRegion}
                onClose={() => setIsMigratingRegion(null)}
                onConfirm={handleMigrateRegion}
                title="Move closer to your app"
                description={
                    <div className="space-y-4">
                        <div className="p-4 bg-[var(--error)]/5 border border-[var(--error)]/20 rounded-[20px] flex items-start gap-3">
                            <Network className="w-5 h-5 text-[var(--error)] shrink-0 mt-0.5" />
                            <div className="space-y-1">
                                <p className="text-sm font-semibold text-[var(--error)]">Why move</p>
                                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                    Moving <strong>{isMigratingRegion?.name}</strong> to <span className="text-[var(--primary)]">{projectRegion}</span> will significantly reduce latency between your application and database.
                                </p>
                            </div>
                        </div>

                        <p className="text-sm font-semibold">
                            Google copies the database and its data to a new one in that region.
                        </p>

                        <div className="p-3 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-start gap-2">
                            <AlertCircle className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                It shows as being set up until the copy is done.
                            </p>
                        </div>
                    </div>
                }
                confirmText={`Migrate to ${projectRegion}`}
                loading={isSubmitting}
            />

            <ConfirmationModal
                isOpen={!!isManagingGuardrails}
                onClose={() => setIsManagingGuardrails(null)}
                title="Query limits"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--error)]/5 border border-[var(--error)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center gap-2">
                                <Activity className="w-4 h-4 text-[var(--error)]" />
                                <span className="text-sm font-semibold text-[var(--error)]">What this does</span>
                            </div>
                            <p className="text-sm font-semibold">
                                Lists queries that take longer than a second or use too much. Many of them slow the whole app down.
                            </p>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)] ml-1">Last hour</Label>
                            <div className="max-h-64 overflow-y-auto space-y-2 custom-scrollbar">
                                {isLoadingGuardrails ? (
                                    <div className="py-8 flex flex-col items-center justify-center gap-2">
                                        <Loader2 className="w-6 h-6 animate-spin text-[var(--primary)]" />
                                        <span className="text-sm text-[var(--muted-foreground)]">Loading queries</span>
                                    </div>
                                ) : guardrailQueries.length === 0 ? (
                                    <div className="py-12 text-center border border-dashed border-[var(--border)] rounded-2xl bg-[var(--muted)]/5">
                                        <CheckCircle2 className="w-8 h-8 text-[var(--success)]/30 mx-auto mb-3" />
                                        <p className="text-sm text-[var(--muted-foreground)]">No slow queries</p>
                                    </div>
                                ) : (
                                    guardrailQueries.map((q, i) => (
                                        <div key={i} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] space-y-2 group">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-sm font-mono font-semibold text-[var(--error)] px-1.5 py-0.5 bg-[var(--error)]/10 rounded">{q.durationMs}ms</span>
                                                    <span className="text-sm text-[var(--muted-foreground)]">{q.database}</span>
                                                </div>
                                                <span className="text-sm text-[var(--muted-foreground)]/60">{new Date(q.startTime).toLocaleTimeString()}</span>
                                            </div>
                                            <div className="p-2 bg-[var(--muted)]/20 rounded font-mono text-sm font-semibold line-clamp-2 text-[var(--foreground)] group-hover:line-clamp-none transition-all">
                                                {q.query}
                                            </div>
                                            <div className="flex items-center justify-between text-sm text-[var(--muted-foreground)]/60">
                                                <span>User: {q.user}</span>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    className="h-5 px-1.5 text-sm font-semibold"
                                                    onClick={() => {
                                                        navigator.clipboard.writeText(q.query);
                                                        toast.success('Query copied for analysis');
                                                    }}
                                                >
                                                    <Copy className="w-2.5 h-2.5 mr-1" />
                                                    Copy
                                                </Button>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>

                        <div className="p-3 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-xl flex items-start gap-2">
                            <Zap className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                Run Explain on them in Data Lab to see if an index is missing.
                            </p>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ComplianceModal
                isOpen={!!isManagingCompliance}
                onClose={() => setIsManagingCompliance(null)}
                storage={isManagingCompliance}
                projectId={projectId}
            />

            <SecurityModal
                isOpen={!!isManagingSecurity}
                onClose={() => setIsManagingSecurity(null)}
                storage={isManagingSecurity}
                projectId={projectId}
            />

            <RbacModal
                isOpen={!!isManagingRbac}
                onClose={() => setIsManagingRbac(null)}
                storage={isManagingRbac}
                projectId={projectId}
            />

            <OptimizationModal
                isOpen={!!isManagingOptimization}
                onClose={() => setIsManagingOptimization(null)}
                storage={isManagingOptimization}
                projectId={projectId}
                onApply={(rec) => {
                    setIsScaling(isManagingOptimization);
                    if (isManagingOptimization?.type.includes('cloud-sql')) {
                        setScaleTier(rec.recommendedTier);
                    } else if (isManagingOptimization?.type === 'memorystore-redis') {
                        setScaleSizeGb(parseInt(rec.recommendedTier));
                    }
                    setIsManagingOptimization(null);
                }}
            />

            <DataPortabilityModal
                isOpen={!!isManagingPortability}
                onClose={() => setIsManagingPortability(null)}
                storage={isManagingPortability}
                projectId={projectId}
            />

            <IaCExportModal
                isOpen={!!isManagingIaC}
                onClose={() => setIsManagingIaC(null)}
                storage={isManagingIaC}
                projectId={projectId}
            />

            <ConfirmationModal
                isOpen={!!isManagingReplicas}
                onClose={() => {
                    setIsManagingReplicas(null);
                    setReplicaRegion('');
                    setReplicaTier('db-f1-micro');
                }}
                title="Read replicas"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center justify-between border-b border-[var(--primary)]/10 pb-4 mb-4">
                                <div className="flex items-center gap-2">
                                    <TrendingUp className="w-4 h-4 text-[var(--primary)]" />
                                    <span className="text-sm font-semibold text-[var(--primary)]">Add a replica</span>
                                </div>
                                <Button
                                    onClick={() => isManagingReplicas && addReadReplica(projectId, isManagingReplicas.id, { region: replicaRegion, tier: replicaTier })}
                                    disabled={isSubmitting}
                                    className="h-8 text-sm font-semibold bg-[var(--primary)]"
                                >
                                    <Plus className="w-3.5 h-3.5 mr-1.5" />
                                    Create it
                                </Button>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Region</Label>
                                    <NativeSelect
                                        value={replicaRegion}
                                        onChange={(e) => setReplicaRegion(e.target.value)}
                                        className="h-8 text-sm font-semibold"
                                    >
                                        <option value="">Project default ({projectRegion})</option>
                                        <option value="us-central1">us-central1 (Iowa)</option>
                                        <option value="us-east1">us-east1 (S. Carolina)</option>
                                        <option value="europe-west1">europe-west1 (Belgium)</option>
                                        <option value="asia-east1">asia-east1 (Taiwan)</option>
                                    </NativeSelect>
                                </div>
                                <div className="space-y-1.5">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Size</Label>
                                    <NativeSelect
                                        value={replicaTier}
                                        onChange={(e) => setReplicaTier(e.target.value)}
                                        className="h-8 text-sm font-semibold"
                                    >
                                        <option value="db-f1-micro">db-f1-micro (shared)</option>
                                        <option value="db-g1-small">db-g1-small (shared)</option>
                                        <option value="db-custom-1-3840">1 vCPU, 3.75 GB</option>
                                    </NativeSelect>
                                </div>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <div className="flex items-center justify-between ml-1">
                                <Label className="text-sm text-[var(--muted-foreground)]">Replicas and their share</Label>
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={handleUpdateWeights}
                                    disabled={isSubmitting}
                                    className="h-6 px-2 text-sm font-semibold text-[var(--primary)]"
                                >
                                    Save shares
                                </Button>
                            </div>
                            <div className="max-h-60 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                                {!(isManagingReplicas?.metadata?.replicas as unknown[])?.length ? (
                                    <div className="py-8 text-center border border-dashed border-[var(--border)] rounded-xl bg-[var(--muted)]/5">
                                        <span className="text-sm text-[var(--muted-foreground)]/50">No replicas yet</span>
                                    </div>
                                ) : (
                                    (isManagingReplicas?.metadata?.replicas as Array<{id: string, name: string, status: string, region: string, tier: string}>).map((r, i) => (
                                        <div key={i} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] space-y-3">
                                            <div className="flex items-center justify-between">
                                                <div className="space-y-1">
                                                    <div className="flex items-center gap-2">
                                                        <span className={cn(
                                                            "text-sm font-semibold px-1.5 py-0.5 rounded",
                                                            r.status === 'DONE' || r.status === 'active' ? "bg-[var(--success)]/10 text-[var(--success)]" : "bg-[var(--info)]/10 text-[var(--info)] animate-pulse"
                                                        )}>
                                                            {r.status === 'DONE' || r.status === 'active' ? 'Active' : 'Provisioning'}
                                                        </span>
                                                        <span className="text-sm font-mono font-semibold">{r.name}</span>
                                                    </div>
                                                    <div className="flex items-center gap-3">
                                                        <span className="text-sm text-[var(--muted-foreground)]">{r.region}</span>
                                                        <span className="text-sm text-[var(--muted-foreground)]">{r.tier}</span>
                                                    </div>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    {(r.status === 'DONE' || r.status === 'active') && (
                                                        <Button
                                                            variant="ghost"
                                                            size="sm"
                                                            onClick={() => isManagingReplicas && promoteReadReplica(projectId, isManagingReplicas.id, r.id)}
                                                            className="h-7 px-2 text-sm font-semibold text-[var(--primary)] hover:bg-[var(--primary)]/10 border border-[var(--primary)]/20"
                                                        >
                                                            Promote
                                                        </Button>
                                                    )}
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        onClick={() => {
                                                            if (confirm('Are you sure you want to delete this read replica? The GCP resource will be destroyed.')) {
                                                                if (isManagingReplicas) deleteReadReplica(projectId, isManagingReplicas.id, r.id);
                                                            }
                                                        }}
                                                        className="h-7 w-7 text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--error)]/10"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </Button>
                                                </div>
                                            </div>

                                            {(r.status === 'DONE' || r.status === 'active') && (
                                                <div className="space-y-1.5 pt-2 border-t border-[var(--border)]">
                                                    <div className="flex items-center justify-between">
                                                        <span className="text-sm text-[var(--muted-foreground)]">Share of reads</span>
                                                        <span className="text-sm font-mono font-semibold text-[var(--primary)]">{replicaWeights[r.id] ?? 100}%</span>
                                                    </div>
                                                    <input
                                                        type="range"
                                                        min="0"
                                                        max="100"
                                                        step="10"
                                                        value={replicaWeights[r.id] ?? 100}
                                                        onChange={(e) => setReplicaWeights(prev => ({ ...prev, [r.id]: parseInt(e.target.value) }))}
                                                        className="w-full accent-[var(--primary)] h-1"
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>

                        <div className="p-3 border border-[var(--primary)]/20 bg-[var(--primary)]/5 rounded-xl flex items-start gap-2">
                            <Zap className="w-3.5 h-3.5 text-[var(--primary)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                Reads are split by these shares. A replica with share 0 is only used when no other one is healthy.
                            </p>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingSessions}
                onClose={() => setIsManagingSessions(null)}
                title="Who is connected"
                size="xl"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <Activity className="w-4 h-4 text-[var(--primary)]" />
                                    <span className="text-sm font-semibold text-[var(--primary)]">Open connections</span>
                                </div>
                                <Button
                                    onClick={() => isManagingSessions && fetchSessions(isManagingSessions.id)}
                                    disabled={isLoadingSessions}
                                    className="h-8 text-sm font-semibold bg-[var(--primary)]"
                                >
                                    {isLoadingSessions ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> : <RefreshCw className="w-3.5 h-3.5 mr-1.5" />}
                                    Refresh
                                </Button>
                            </div>
                            <p className="text-sm font-semibold">
                                See which queries run right now, and stop one that hangs.
                            </p>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)] ml-1">Right now</Label>
                            <div className="max-h-96 overflow-y-auto space-y-2 custom-scrollbar">
                                {isLoadingSessions ? (
                                    <div className="py-12 flex flex-col items-center justify-center gap-2">
                                        <Loader2 className="w-8 h-8 animate-spin text-[var(--primary)]" />
                                        <span className="text-sm text-[var(--muted-foreground)]">Loading connections</span>
                                    </div>
                                ) : sessions.length === 0 ? (
                                    <div className="py-12 text-center border border-dashed border-[var(--border)] rounded-2xl bg-[var(--muted)]/5">
                                        <MonitorPlay className="w-8 h-8 text-[var(--muted-foreground)]/30 mx-auto mb-3" />
                                        <p className="text-sm text-[var(--muted-foreground)]">Nobody is running a query</p>
                                    </div>
                                ) : (
                                    sessions.map((s) => (
                                        <div key={s.id} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] space-y-2 group hover:border-[var(--primary)]/30 transition-all">
                                            <div className="flex items-center justify-between">
                                                <div className="flex items-center gap-2">
                                                    <span className={cn(
                                                        "text-sm font-mono font-semibold px-1.5 py-0.5 rounded",
                                                        s.state === 'active' || s.state === 'RUNNING' ? "bg-[var(--success)]/10 text-[var(--success)]" : "bg-[var(--muted)]/20 text-[var(--muted-foreground)]"
                                                    )}>
                                                        PID: {s.id}
                                                    </span>
                                                    <span className="text-sm font-semibold text-[var(--primary)]">{s.user}@{s.database}</span>
                                                </div>
                                                <div className="flex items-center gap-3">
                                                    <span className={cn(
                                                        "text-sm font-mono font-semibold",
                                                        s.durationMs > 1000 ? "text-[var(--error)]" : "text-[var(--muted-foreground)]"
                                                    )}>{s.durationMs}ms</span>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        onClick={() => isManagingSessions && handleTerminateSession(isManagingSessions.id, s.id)}
                                                        className="h-6 w-6 text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--error)]/10"
                                                        title="Terminate Session"
                                                    >
                                                        <UserX className="w-3.5 h-3.5" />
                                                    </Button>
                                                </div>
                                            </div>
                                            <div className="p-2 bg-[var(--muted)]/20 rounded font-mono text-sm font-semibold line-clamp-2 text-[var(--foreground)] group-hover:line-clamp-none transition-all">
                                                {s.query}
                                            </div>
                                            <div className="flex items-center justify-between text-sm text-[var(--muted-foreground)]/60">
                                                <span>Client: {s.clientAddress}</span>
                                                <span>Started: {new Date(s.startTime).toLocaleTimeString()}</span>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>

                        <div className="p-3 border border-[var(--warning)]/20 bg-[var(--warning)]/5 rounded-xl flex items-start gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 text-[var(--warning)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                Stopping a connection undoes whatever it has not saved yet.
                            </p>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingLogs}
                onClose={() => {
                    setIsManagingLogs(null);
                    setLogs([]);
                }}
                title="Database logs"
                size="xl"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-4">
                                <div className="flex items-center gap-2">
                                    <Activity className="w-4 h-4 text-[var(--primary)]" />
                                    <span className="text-sm font-semibold">Database logs</span>
                                </div>
                                <div className="flex items-center gap-2">
                                    <div className="relative w-48">
                                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--muted-foreground)]" />
                                        <Input
                                            value={logSearch}
                                            onChange={(e) => setLogSearch(e.target.value)}
                                            placeholder="Find in the logs"
                                            className="h-8 pl-8 text-sm font-semibold"
                                        />
                                    </div>
                                    <NativeSelect
                                        value={logSeverity}
                                        onChange={(e) => {
                                            setLogSeverity(e.target.value);
                                            if (isManagingLogs) fetchLogs(isManagingLogs.id, e.target.value);
                                        }}
                                        className="h-8 text-sm font-semibold w-28"
                                    >
                                        <option value="">All</option>
                                        <option value="INFO">Info</option>
                                        <option value="WARNING">Warning</option>
                                        <option value="ERROR">Error</option>
                                        <option value="CRITICAL">Critical</option>
                                    </NativeSelect>
                                    <Button
                                        onClick={() => isManagingLogs && fetchLogs(isManagingLogs.id, logSeverity)}
                                        disabled={isLoadingLogs}
                                        className="h-8 px-2 text-sm font-semibold bg-[var(--primary)]"
                                    >
                                        {isLoadingLogs ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                                    </Button>
                                </div>
                            </div>
                            <p className="text-sm font-semibold">
                                What the database itself writes: connections, warnings and errors.
                            </p>
                        </div>

                        <div className="p-4 bg-[var(--card)] border border-[var(--border)] rounded-[20px] font-mono text-sm font-semibold overflow-hidden">
                            <div className="max-h-[400px] overflow-y-auto custom-scrollbar space-y-1.5 pr-2">
                                {isLoadingLogs ? (
                                    <div className="py-20 flex flex-col items-center justify-center gap-3">
                                        <Loader2 className="w-8 h-8 animate-spin text-[var(--primary)]" />
                                        <span className="text-sm text-[var(--muted-foreground)]">Loading logs</span>
                                    </div>
                                ) : logs.length === 0 ? (
                                    <div className="py-20 text-center border border-dashed border-[var(--border)] rounded-xl bg-[var(--muted)]/5">
                                        <p className="text-sm text-[var(--muted-foreground)]">No lines match</p>
                                    </div>
                                ) : (
                                    logs.filter(l => !logSearch || l.textPayload.toLowerCase().includes(logSearch.toLowerCase())).map((l, i) => (
                                        <div key={l.insertId || i} className="group border-b border-[var(--border)]/30 pb-1.5 last:border-0 hover:bg-[var(--primary)]/5 px-1 rounded transition-colors">
                                            <div className="flex items-center gap-3 mb-0.5">
                                                <span className="text-sm text-[var(--muted-foreground)]/60 min-w-[120px]">{new Date(l.timestamp).toLocaleString()}</span>
                                                <span className={cn(
                                                    "text-sm font-semibold px-1 rounded border",
                                                    l.severity === 'ERROR' || l.severity === 'CRITICAL' ? "bg-[var(--error)]/10 text-[var(--error)] border-[var(--error)]/20" :
                                                    l.severity === 'WARNING' ? "bg-[var(--warning)]/10 text-[var(--warning)] border-[var(--warning)]/20" :
                                                    "bg-[var(--info)]/10 text-[var(--info)] border-[var(--info)]/20"
                                                )}>{l.severity}</span>
                                            </div>
                                            <p className="text-sm font-semibold text-[var(--foreground)]/90 leading-relaxed whitespace-pre-wrap break-all">
                                                {l.textPayload}
                                            </p>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>

                        <div className="p-3 bg-[var(--info)]/5 border border-[var(--info)]/20 rounded-[20px] flex items-start gap-2">
                            <Activity className="w-3.5 h-3.5 text-[var(--info)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                TIP: USE THE FILTER DROPDOWN TO ISOLATE ERROR-LEVEL LOGS DURING INCIDENT RESPONSE. SEARCH FOR &quot;DEADLOCK&quot; OR &quot;TIMEOUT&quot; TO IDENTIFY CONCURRENCY ISSUES.
                            </p>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingFailover}
                onClose={() => setIsManagingFailover(null)}
                onConfirm={handleUpdateFailover}
                title="Failover"
                size="md"
                description={
                    <div className="space-y-6">
                        <div className="flex items-center justify-between p-4 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                            <div className="space-y-0.5">
                                <Label className="text-sm font-semibold">Take over automatically</Label>
                                <p className="text-sm text-[var(--muted-foreground)]">Watches the main database and is ready to switch to a replica</p>
                            </div>
                            <input
                                type="checkbox"
                                checked={failoverEnabled}
                                onChange={(e) => setFailoverEnabled(e.target.checked)}
                                className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                            />
                        </div>

                        <div className={cn("space-y-6 transition-opacity", !failoverEnabled && "opacity-40 pointer-events-none")}>
                            <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <Label className="text-sm text-[var(--muted-foreground)]">Missed checks before it counts as down</Label>
                                    <span className="text-sm font-mono font-semibold text-[var(--primary)]">{failoverThreshold} cycles</span>
                                </div>
                                <input
                                    type="range"
                                    min="2"
                                    max="10"
                                    step="1"
                                    value={failoverThreshold}
                                    onChange={(e) => setFailoverThreshold(parseInt(e.target.value))}
                                    className="w-full accent-[var(--primary)]"
                                />
                                <p className="text-sm text-[var(--muted-foreground)]/60">
                                    Failover triggered after {failoverThreshold} consecutive unhealthy heartbeats.
                                </p>
                            </div>

                            <div className="flex items-center justify-between p-4 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                <div className="space-y-0.5">
                                    <Label className="text-sm font-semibold">Switch without asking</Label>
                                    <p className="text-sm text-[var(--muted-foreground)]">The best healthy replica becomes the main database</p>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={autoPromote}
                                    onChange={(e) => setAutoPromote(e.target.checked)}
                                    className="h-5 w-5 shrink-0 accent-[var(--primary)]"
                                />
                            </div>
                        </div>

                        <div className="p-4 bg-[var(--warning)]/5 border border(--warning)]/20 rounded-xl flex items-start gap-3">
                            <Activity className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                            <div className="space-y-1">
                                <p className="text-sm font-semibold text-[var(--warning)]">What happens</p>
                                <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                    The fastest healthy replica becomes the main database, and your running apps get its address.
                                </p>
                            </div>
                        </div>
                    </div>
                }
                confirmText="Save"
                loading={isSubmitting}
            />

            <ConfirmationModal
                isOpen={!!isManagingSharing}
                onClose={() => setIsManagingSharing(null)}
                title="Share with projects"
                size="md"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center gap-2">
                                <MonitorPlay className="w-4 h-4 text-[var(--primary)]" />
                                <span className="text-sm font-semibold">One database, several projects</span>
                            </div>
                            <p className="text-sm font-semibold">
                                The other project gets the same connection string. You can stop sharing at any time.
                            </p>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)] ml-1">Share with</Label>
                            <div className="flex gap-2">
                                <NativeSelect
                                    value={selectedImportProjectId}
                                    onChange={(e) => setSelectedImportProjectId(e.target.value)}
                                    className="h-9 text-sm font-semibold"
                                >
                                    <option value="">Pick a project</option>
                                    {allProjects.filter(p => !isManagingSharing?.sharedWithProjects?.includes(p.id)).map(p => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </NativeSelect>
                                <Button
                                    disabled={!selectedImportProjectId || isSubmitting}
                                    onClick={() => isManagingSharing && handleShare(isManagingSharing.id, selectedImportProjectId, 'share')}
                                    className="h-9 px-4 text-sm font-semibold bg-[var(--primary)]"
                                >
                                    Share
                                </Button>
                            </div>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)] ml-1">Shared with</Label>
                            <div className="space-y-2">
                                {!isManagingSharing?.sharedWithProjects?.length ? (
                                    <div className="py-6 text-center border border-dashed border-[var(--border)] rounded-xl bg-[var(--muted)]/5">
                                        <p className="text-sm text-[var(--muted-foreground)]">Not shared yet</p>
                                    </div>
                                ) : (
                                    isManagingSharing.sharedWithProjects.map((pId) => {
                                        const p = allProjects.find(proj => proj.id === pId);
                                        return (
                                            <div key={pId} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div>
                                                        <p className="text-sm font-semibold">{p?.name || 'Unknown project'}</p>
                                                        <p className="text-sm text-[var(--muted-foreground)]">{pId}</p>
                                                    </div>
                                                </div>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => handleShare(isManagingSharing.id, pId, 'revoke')}
                                                    className="h-8 w-8 text-[var(--muted-foreground)] hover:text-[var(--error)] hover:bg-[var(--error)]/10"
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                </Button>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingRegression}
                onClose={() => {
                    setIsManagingRegression(null);
                    setRegressionReport(null);
                }}
                title="Slower since a deploy"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--error)]/5 border border-[var(--error)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center gap-2">
                                <ShieldAlert className="w-4 h-4 text-[var(--error)]" />
                                <span className="text-sm font-semibold text-[var(--error)]">Slower than before</span>
                            </div>
                            <p className="text-sm font-semibold">
                                Queries take clearly longer since the last production deploy.
                            </p>
                        </div>

                        {isLoadingRegression ? (
                            <div className="py-20 flex flex-col items-center justify-center gap-3">
                                <Loader2 className="w-8 h-8 animate-spin text-[var(--primary)]" />
                                <span className="text-sm text-[var(--muted-foreground)]">Comparing</span>
                            </div>
                        ) : !regressionReport || !regressionReport.hasRegression ? (
                            <div className="py-20 text-center border border-dashed border-[var(--border)] rounded-2xl bg-[var(--muted)]/5">
                                <CheckCircle2 className="w-8 h-8 text-[var(--success)]/30 mx-auto mb-3" />
                                <p className="text-sm text-[var(--muted-foreground)]">No clear difference</p>
                            </div>
                        ) : (
                            <div className="space-y-6 animate-in fade-in slide-in-from-top-2">
                                <div className="grid grid-cols-3 gap-4">
                                    <div className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                        <span className="block text-sm text-[var(--muted-foreground)] mb-1">Average</span>
                                        <span className={cn("text-sm font-mono font-semibold", regressionReport.metrics.latencyDelta > 15 ? "text-[var(--error)]" : "text-[var(--primary)]")}>
                                            +{regressionReport.metrics.latencyDelta}%
                                        </span>
                                    </div>
                                    <div className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                        <span className="block text-sm text-[var(--muted-foreground)] mb-1">Slowest 1%</span>
                                        <span className={cn("text-sm font-mono font-semibold", regressionReport.metrics.p99Delta > 50 ? "text-[var(--error)]" : "text-[var(--primary)]")}>
                                            +{regressionReport.metrics.p99Delta}ms
                                        </span>
                                    </div>
                                    <div className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                        <span className="block text-sm text-[var(--muted-foreground)] mb-1">Errors</span>
                                        <span className={cn("text-sm font-mono font-semibold", regressionReport.metrics.errorRateDelta > 0.5 ? "text-[var(--error)]" : "text-[var(--success)]")}>
                                            +{regressionReport.metrics.errorRateDelta}%
                                        </span>
                                    </div>
                                </div>

                                {regressionReport.regressedQueries.length > 0 && (
                                    <div className="space-y-3">
                                        <Label className="text-sm text-[var(--muted-foreground)] ml-1">Slower queries</Label>
                                        <div className="space-y-2">
                                            {regressionReport.regressedQueries.map((q, i) => (
                                                <div key={i} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] flex items-center justify-between group hover:border-[var(--error)]/30 transition-all">
                                                    <div className="space-y-1">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-sm font-semibold text-[var(--primary)]">{q.queryHash}</span>
                                                            <span className="text-sm font-semibold text-[var(--error)] px-1.5 py-0.5 bg-[var(--error)]/10 rounded">+{q.delta}%</span>
                                                        </div>
                                                        <p className="text-sm text-[var(--muted-foreground)]">
                                                            Baseline: {q.previousLatency}ms → <span className="text-[var(--foreground)]">{q.currentLatency}ms</span>
                                                        </p>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {regressionReport.correlatedMigrations && regressionReport.correlatedMigrations.length > 0 && (
                                    <div className="space-y-3">
                                        <Label className="text-sm text-[var(--muted-foreground)] ml-1">Migrations that ran just before</Label>
                                        <div className="space-y-2">
                                            {regressionReport.correlatedMigrations.map((m) => (
                                                <div key={m.id} className="p-3 border border-[var(--error)]/30 rounded-[20px] bg-[var(--error)]/5 flex items-center justify-between">
                                                    <div className="space-y-1">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-sm font-semibold text-[var(--error)]">Likely cause</span>
                                                            <span className="text-sm font-mono font-semibold">{m.name}</span>
                                                        </div>
                                                        <p className="text-sm text-[var(--muted-foreground)]">Applied: {new Date(m.appliedAt).toLocaleString()}</p>
                                                    </div>
                                                    <Button
                                                        variant="outline"
                                                        size="sm"
                                                        onClick={() => {
                                                            setIsManagingMigrations(isManagingRegression);
                                                            setRollbackCommand(`${m.provider === 'prisma' ? 'prisma migrate resolve --rolled-back ' : ''}${m.name}`);
                                                            setIsManagingRegression(null);
                                                        }}
                                                        className="h-7 text-sm font-semibold border-[var(--error)]/30 text-[var(--error)] hover:bg-[var(--error)]/10"
                                                    >
                                                        Undo it
                                                    </Button>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                <div className="p-3 bg-[var(--error)]/5 border border-[var(--error)]/20 rounded-[20px] flex items-start gap-2">
                                    <ShieldAlert className="w-3.5 h-3.5 text-[var(--error)] shrink-0 mt-0.5" />
                                    <p className="text-sm font-medium text-[var(--error)] leading-relaxed">
                                        CRITICAL: Telemetry indicates that deployment {regressionReport.deploymentId?.substring(0, 8)} has introduced performance regressions. Rollback or index optimization may be required.
                                    </p>
                                </div>
                            </div>
                        )}
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingLeaks}
                onClose={() => setIsManagingLeaks(null)}
                title="Connections that stay open"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--error)]/5 border border-[var(--error)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <Activity className="w-4 h-4 text-[var(--error)]" />
                                    <span className="text-sm font-semibold text-[var(--error)]">Connections are not closed</span>
                                </div>
                                <Button
                                    onClick={() => isManagingLeaks && healConnectionPool(projectId, isManagingLeaks.id)}
                                    className="h-8 text-sm font-semibold bg-[var(--primary)]"
                                >
                                    Close idle connections
                                </Button>
                            </div>
                            <p className="text-sm font-semibold">
                                {(isManagingLeaks?.metadata?.connectionLeak as ConnectionLeakReport | undefined)?.recommendation || 'Potential connection leak detected. Multiple idle sessions from the same source often indicate unclosed connections.'}
                            </p>
                        </div>

                        <div className="space-y-3">
                            <Label className="text-sm text-[var(--muted-foreground)] ml-1">Where they come from</Label>
                            <div className="max-h-64 overflow-y-auto space-y-2 custom-scrollbar">
                                {!(isManagingLeaks?.metadata?.connectionLeak as ConnectionLeakReport | undefined)?.leakedClients?.length ? (
                                    <div className="py-8 text-center border border-dashed border-[var(--border)] rounded-xl bg-[var(--muted)]/5">
                                        <p className="text-sm text-[var(--muted-foreground)]">No single source stands out</p>
                                    </div>
                                ) : (
                                    ((isManagingLeaks!.metadata!.connectionLeak as ConnectionLeakReport).leakedClients).map((c, i) => (
                                        <div key={i} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] flex items-center justify-between group hover:border-[var(--primary)]/30 transition-all">
                                            <div className="space-y-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-sm font-mono font-semibold text-[var(--primary)]">{c.address}</span>
                                                    <span className="text-sm font-semibold text-[var(--error)] px-1.5 py-0.5 bg-[var(--error)]/10 rounded">{c.idleCount} Idle</span>
                                                </div>
                                                <p className="text-sm text-[var(--muted-foreground)]">
                                                    Oldest session: {new Date(c.oldestSessionStart).toLocaleString()}
                                                </p>
                                            </div>
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => isManagingLeaks && healConnectionPool(projectId, isManagingLeaks.id, c.address)}
                                                className="h-7 text-sm font-semibold border-[var(--primary)]/30 text-[var(--primary)] hover:bg-[var(--primary)]/10"
                                            >
                                                Terminate
                                            </Button>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>

                        <div className="p-3 bg-[var(--warning)]/5 border border-[var(--warning)]/20 rounded-[20px] flex items-start gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 text-[var(--warning)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                CRITICAL: Connection leaks can saturate the database, leading to application downtime. The &quot;Heal Pool&quot; action terminates idle sessions to reclaim connection slots immediately.
                            </p>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingBenchmark}
                onClose={() => setIsManagingBenchmark(null)}
                title="Speed test result"
                size="lg"
                description={
                    <div className="space-y-6">
                        {isManagingBenchmark?.benchmarkReport && (
                            <>
                                <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] flex items-center justify-between">
                                    <div>
                                        <span className="text-sm text-[var(--muted-foreground)]">Score</span>
                                        <div className="text-2xl font-semibold text-[var(--primary)]">{isManagingBenchmark.benchmarkReport.score}/100</div>
                                    </div>
                                    <div className="text-right">
                                        <span className="text-sm text-[var(--muted-foreground)]">Last run</span>
                                        <div className="text-sm font-semibold">{new Date(isManagingBenchmark.benchmarkReport.lastScannedAt).toLocaleString()}</div>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div className="p-4 border border-[var(--border)] rounded-[20px] space-y-4">
                                        <div className="flex items-center gap-2">
                                            <ArrowRight className="w-4 h-4 text-[var(--success)]" />
                                            <span className="text-sm font-semibold">Reading</span>
                                        </div>
                                        <div className="space-y-2">
                                            <div className="flex justify-between">
                                                <span className="text-sm text-[var(--muted-foreground)]">Time per query</span>
                                                <span className="text-sm font-mono font-semibold">{isManagingBenchmark.benchmarkReport.read.latencyMs}ms</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-sm text-[var(--muted-foreground)]">Queries a second</span>
                                                <span className="text-sm font-mono font-semibold">{isManagingBenchmark.benchmarkReport.read.iops}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-sm text-[var(--muted-foreground)]">Throughput</span>
                                                <span className="text-sm font-mono font-semibold">{isManagingBenchmark.benchmarkReport.read.throughputMbps} Mbps</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="p-4 border border-[var(--border)] rounded-[20px] space-y-4">
                                        <div className="flex items-center gap-2">
                                            <ArrowRight className="w-4 h-4 text-[var(--primary)] rotate-180" />
                                            <span className="text-sm font-semibold">Writing</span>
                                        </div>
                                        <div className="space-y-2">
                                            <div className="flex justify-between">
                                                <span className="text-sm text-[var(--muted-foreground)]">Time per query</span>
                                                <span className="text-sm font-mono font-semibold">{isManagingBenchmark.benchmarkReport.write.latencyMs}ms</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-sm text-[var(--muted-foreground)]">Queries a second</span>
                                                <span className="text-sm font-mono font-semibold">{isManagingBenchmark.benchmarkReport.write.iops}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-sm text-[var(--muted-foreground)]">Throughput</span>
                                                <span className="text-sm font-mono font-semibold">{isManagingBenchmark.benchmarkReport.write.throughputMbps} Mbps</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="p-3 bg-[var(--muted)]/5 border border-[var(--border)] rounded-[20px] flex items-center justify-between">
                                    <span className="text-sm text-[var(--muted-foreground)]">Length of the test</span>
                                    <span className="text-sm font-mono font-semibold">{isManagingBenchmark.benchmarkReport.totalDurationMs}ms</span>
                                </div>
                            </>
                        )}

                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] space-y-2">
                            <div className="flex items-center gap-2">
                                <Activity className="w-4 h-4 text-[var(--primary)]" />
                                <span className="text-sm font-semibold">How it is measured</span>
                            </div>
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                Small reads and writes in a temporary table. It shows how fast the connection and the database answer.
                            </p>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />

            <ConfirmationModal
                isOpen={!!isManagingTelemetry}
                onClose={() => setIsManagingTelemetry(null)}
                title="Query timings"
                size="lg"
                description={
                    <div className="space-y-6">
                        <div className="p-4 bg-[var(--primary)]/5 border border-[var(--primary)]/20 rounded-[20px] space-y-4">
                            <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <TrendingUp className="w-4 h-4 text-[var(--primary)]" />
                                    <span className="text-sm font-semibold">Measured in your app</span>
                                </div>
                                <Button
                                    onClick={() => isManagingTelemetry && fetchTelemetry(isManagingTelemetry.id)}
                                    disabled={isLoadingTelemetry}
                                    className="h-8 text-sm font-semibold bg-[var(--primary)]"
                                >
                                    {isLoadingTelemetry ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1" />}
                                    Refresh
                                </Button>
                            </div>
                            <p className="text-sm font-semibold">
                                Your app reports how long its queries take. The code for that is under Use it in your code.
                            </p>
                        </div>

                        {isLoadingTelemetry ? (
                            <div className="py-20 flex flex-col items-center justify-center gap-3">
                                <Loader2 className="w-8 h-8 animate-spin text-[var(--primary)]" />
                                <span className="text-sm text-[var(--muted-foreground)]">Loading timings</span>
                            </div>
                        ) : !telemetryData || (Array.isArray(telemetryData) && (telemetryData as TelemetryEvent[]).length === 0) || (typeof telemetryData === 'object' && !Array.isArray(telemetryData) && !(telemetryData as TelemetryData).summary) ? (
                            <div className="py-20 text-center border border-dashed border-[var(--border)] rounded-2xl bg-[var(--muted)]/5">
                                <Activity className="w-8 h-8 text-[var(--muted-foreground)]/30 mx-auto mb-3" />
                                <p className="text-sm text-[var(--muted-foreground)]">Your app has not reported any timings yet</p>
                            </div>
                        ) : (
                            <div className="space-y-6">
                                {typeof telemetryData === 'object' && !Array.isArray(telemetryData) && (telemetryData as TelemetryData).summary && (
                                    <div className="grid grid-cols-3 gap-4 animate-in fade-in slide-in-from-top-2">
                                        <div className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                            <span className="block text-sm text-[var(--muted-foreground)] mb-1">Slowest 1%</span>
                                            <span className={cn("text-sm font-mono font-semibold", (telemetryData as TelemetryData).summary!.p99 > 500 ? "text-[var(--error)]" : "text-[var(--primary)]")}>
                                                {(telemetryData as TelemetryData).summary!.p99}ms
                                            </span>
                                        </div>
                                        <div className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                            <span className="block text-sm text-[var(--muted-foreground)] mb-1">Errors</span>
                                            <span className={cn("text-sm font-mono font-semibold", (telemetryData as TelemetryData).summary!.errorRate > 5 ? "text-[var(--error)]" : "text-[var(--success)]")}>
                                                {(telemetryData as TelemetryData).summary!.errorRate}%
                                            </span>
                                        </div>
                                        <div className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--muted)]/5">
                                            <span className="block text-sm text-[var(--muted-foreground)] mb-1">Queries, 24 hours</span>
                                            <span className="text-sm font-mono font-semibold">{(telemetryData as TelemetryData).summary!.totalRequests}</span>
                                        </div>
                                    </div>
                                )}

                                {typeof telemetryData === 'object' && !Array.isArray(telemetryData) && (telemetryData as TelemetryData).timeseries && (
                                    <div className="space-y-3">
                                        <Label className="text-sm text-[var(--muted-foreground)] ml-1">Last 24 hours</Label>
                                        <div className="h-32 flex items-end gap-1.5 px-2 pb-2 border-b border-[var(--border)] bg-[var(--card)] rounded-xl relative overflow-hidden">
                                            {(telemetryData as TelemetryData).timeseries!.map((point: NonNullable<TelemetryData['timeseries']>[0], i: number) => {
                                                const maxLatency = Math.max(...(telemetryData as TelemetryData).timeseries!.map((p: NonNullable<TelemetryData['timeseries']>[0]) => p.avgLatency), 1);
                                                const height = (point.avgLatency / maxLatency) * 80;
                                                return (
                                                    <div key={i} className="flex-1 bg-[var(--primary)]/20 border-t-2 border-[var(--primary)] rounded-t-sm transition-all hover:bg-[var(--primary)]/40 relative group/point" style={{ height: `${height}%` }}>
                                                        <div className="absolute -top-8 left-1/2 -translate-x-1/2 opacity-0 group-hover/point:opacity-100 transition-opacity z-10">
                                                            <div className="bg-[var(--popover)] border border-[var(--border)] px-2 py-1 rounded text-sm font-mono font-semibold whitespace-nowrap">
                                                                {point.avgLatency}ms | {point.requestCount} reqs
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {typeof telemetryData === 'object' && !Array.isArray(telemetryData) && (telemetryData as TelemetryData).insights && (
                                    <div className="space-y-3">
                                        <Label className="text-sm text-[var(--muted-foreground)] ml-1">Slowest queries</Label>
                                        <div className="space-y-2">
                                            {(telemetryData as TelemetryData).insights!.map((insight: NonNullable<TelemetryData['insights']>[0], i: number) => (
                                                <div key={i} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] flex items-center justify-between group hover:border-[var(--primary)]/30 transition-all">
                                                    <div className="space-y-1">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-sm font-semibold text-[var(--primary)]">{insight.queryHash}</span>
                                                            <span className="text-sm text-[var(--muted-foreground)]/60">({insight.count} calls)</span>
                                                        </div>
                                                        <p className="text-sm text-[var(--muted-foreground)]">Average: <span className="text-[var(--foreground)]">{insight.avgLatency}ms</span></p>
                                                    </div>
                                                    <div className="text-right">
                                                        <span className="text-sm font-mono font-semibold text-[var(--error)]">Max {insight.maxLatency}ms</span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {Array.isArray(telemetryData) && (
                                    <div className="space-y-3">
                                        <Label className="text-sm text-[var(--muted-foreground)] ml-1">Every report</Label>
                                        <div className="max-h-64 overflow-y-auto space-y-2 custom-scrollbar">
                                            {(telemetryData as TelemetryEvent[]).map((t, i) => (
                                                <div key={i} className="p-3 border border-[var(--border)] rounded-[20px] bg-[var(--background)] space-y-2">
                                                    <div className="flex items-center justify-between">
                                                        <div className="flex items-center gap-2">
                                                            <span className={cn(
                                                                "text-sm font-mono font-semibold px-1.5 py-0.5 rounded",
                                                                (t as TelemetryEvent).success ? "bg-[var(--success)]/10 text-[var(--success)]" : "bg-[var(--error)]/10 text-[var(--error)]"
                                                            )}>
                                                                {t.durationMs}ms
                                                            </span>
                                                            <span className="text-sm font-semibold text-[var(--primary)]">{t.queryHash}</span>
                                                        </div>
                                                        <span className="text-sm text-[var(--muted-foreground)]/60">{new Date(t.timestamp).toLocaleTimeString()}</span>
                                                    </div>
                                                    {t.error && (
                                                        <p className="text-sm font-semibold text-[var(--error)] truncate">Error: {t.error}</p>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="p-3 bg-[var(--info)]/5 border border-[var(--info)]/20 rounded-[20px] flex items-start gap-2">
                            <ShieldCheck className="w-3.5 h-3.5 text-[var(--info)] shrink-0 mt-0.5" />
                            <p className="text-sm text-[var(--muted-foreground)] leading-relaxed">
                                Reports need the API key of the project and are kept for 24 hours.
                            </p>
                        </div>
                    </div>
                }
                showConfirm={false}
                showCancel={false}
            />
        </Panel>
    );
}

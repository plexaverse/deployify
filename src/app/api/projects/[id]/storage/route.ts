import { NextRequest, NextResponse } from 'next/server';
import { sanitizeClientMetadata } from '@/lib/storage-metadata';
import { resolveManagedResourceName, UNBOUND_RESOURCE_ERROR, resourceFamily } from '@/lib/gcp/resource-ownership';
import { getSession } from '@/lib/auth';
import { updateProject } from '@/lib/db';
import { logAuditEvent } from '@/lib/audit';
import { checkProjectAccess } from '@/middleware/rbac';
import { upsertSecret, deleteSecret } from '@/lib/gcp/secrets';
import { createInstance as createCloudSqlInstance, deleteInstance as deleteCloudSqlInstance, updateInstanceSettings as updateCloudSqlSettings } from '@/lib/gcp/cloudsql';
import { createCluster as createAlloyDbCluster, deleteInstance as deleteAlloyDbInstance, deleteCluster as deleteAlloyDbCluster } from '@/lib/gcp/alloydb';
import { createInstance as createMemorystoreInstance, deleteInstance as deleteMemorystoreInstance, updateInstanceSize as updateMemorystoreSize } from '@/lib/gcp/memorystore';
import { createDatabase as createFirestoreDatabase, deleteDatabase as deleteFirestoreDatabase } from '@/lib/gcp/firestore-admin';
import { createSpannerInstance, deleteInstance as deleteSpannerInstance } from '@/lib/gcp/spanner';
import { createDataset as createBigQueryDataset, deleteDataset as deleteBigQueryDataset } from '@/lib/gcp/bigquery-admin';
import { deriveTopology } from '@/lib/gcp/topology';
import { config } from '@/lib/config';
import { checkStorageProvisionGate } from '@/lib/billing/provision-gate';
import type { StorageConfig } from '@/types';
import { validateConnectorInput } from '@/lib/storage-input';
import { isSafeGcpSegment } from '@/lib/gcp/path';
import { toPublicStorageConfig } from '@/lib/public-project';
import { claimKey, dropClaim, recordClaim, withoutClaim } from '@/lib/gcp/resource-claims';
import { deployifyLabels } from '@/lib/gcp/labeling';

// Generate unique ID for storage configs
function generateStorageId(): string {
    return `storage_${Date.now().toString(36)}${Math.random().toString(36).substring(2, 8)}`;
}



// GET - List all storage configurations for a project
export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const access = await checkProjectAccess(session.user.id, id);

        if (!access.allowed) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        const { project } = access;
        const storageConfigs = (project.storageConfigs || []).map(config => {
            // Phase 120: Attach Topology
            config.topology = deriveTopology(config);

            return toPublicStorageConfig(config);
        });

        return NextResponse.json({ success: true, storageConfigs });
    } catch (error) {
        console.error('Failed to get storage configs:', error);
        return NextResponse.json({ error: 'Failed to get storage configurations' }, { status: 500 });
    }
}

// POST - Add a new storage configuration
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const access = await checkProjectAccess(session.user.id, id);

        if (!access.allowed) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        if (access.role === 'viewer') {
            return NextResponse.json({ error: 'Forbidden: Viewers cannot manage storage' }, { status: 403 });
        }

        const { project } = access;
        const body = await request.json();
        const { type, name, environment = 'both', connectionString, envKey, branchingSettings, autoMigration, migrationCommand, provision = false, region, providerApiKey, dbPassword, providerProjectId, autoMaintenanceWindow } = body;
        let metadata = sanitizeClientMetadata(body.metadata, `POST project ${id}`);

        // autoSync and secretOnly can be passed at top level or inside metadata
        const autoSync = body.autoSync || metadata?.autoSync || false;
        const secretOnly = body.secretOnly !== undefined ? body.secretOnly : (metadata?.secretOnly || false);

        if (!type || !name) {
            return NextResponse.json({ error: 'Type and name are required' }, { status: 400 });
        }

        const inputError = validateConnectorInput({ region, metadata, providerProjectId, branchingSettings });
        if (inputError) {
            return NextResponse.json({ error: inputError }, { status: 400 });
        }

        const storageId = generateStorageId();
        let finalConnectionString = connectionString;
        let connectionStringSecretId: string | undefined;
        let providerApiKeySecretId: string | undefined;
        let status: StorageConfig['status'] = 'active';
        let operationName: string | undefined;
        let resourceName: string | undefined;

        /**
         * Standard Provisioning Flow
         */
        if (provision) {
            // Size and number of paid instances; see src/lib/billing/provision-gate.ts.
            const gate = await checkStorageProvisionGate({
                ownerUserId: project.userId,
                storageType: type,
                requestedTier: metadata?.tier,
                requestedHighAvailability: metadata?.highAvailability,
                requestedSize: metadata,
                createsNewInstance: true,
            });
            if (gate.blocked) {
                return NextResponse.json({ error: gate.message }, { status: gate.status || 400 });
            }

            const targetRegion = region || project.region || 'us-central1';

            // Backend Regional Alignment Enforcement
            if (project.region && targetRegion !== project.region) {
                console.warn(`[RegionalAlignment] Project compute is in ${project.region} but storage is being provisioned in ${targetRegion}. Latency overhead expected.`);
            }

            status = 'provisioning';
            // Candidate name for the GCP create call. It is NOT ownership: it is derived from
            // the free-text display name, so it is only promoted to metadata.resourceName below
            // once a resource was actually provisioned. Persisting it unconditionally let a
            // tenant launder a victim's instance name through the server into a key that
            // resolveOwnedResourceNames() trusts.
            const candidateResourceName = String(name).toLowerCase().replace(/\s+/g, '-');
            if (!isSafeGcpSegment(candidateResourceName)) {
                return NextResponse.json({ error: 'Name can only contain letters, numbers, spaces, - and _.' }, { status: 400 });
            }
            resourceName = candidateResourceName;
            const labels = deployifyLabels(project, environment);

            try {
                let provisionResult;
                if (type === 'cloud-sql-postgres' && resourceName) {
                    provisionResult = await createCloudSqlInstance(resourceName, 'postgres', targetRegion, {
                        highAvailability: metadata?.highAvailability,
                        pitrEnabled: metadata?.pitrEnabled,
                        tier: metadata?.tier,
                        labels
                    });
                    finalConnectionString = provisionResult.connectionString;
                } else if (type === 'cloud-sql-mysql' && resourceName) {
                    provisionResult = await createCloudSqlInstance(resourceName, 'mysql', targetRegion, {
                        highAvailability: metadata?.highAvailability,
                        pitrEnabled: metadata?.pitrEnabled,
                        tier: metadata?.tier,
                        labels
                    });
                    finalConnectionString = provisionResult.connectionString;
                } else if (type === 'memorystore-redis' && resourceName) {
                    const vpcNetwork = project.vpcNetwork || 'default';
                    provisionResult = await createMemorystoreInstance(resourceName, targetRegion, {
                        authorizedNetwork: vpcNetwork,
                        labels
                    });
                    finalConnectionString = provisionResult.connectionString;
                } else if (type === 'firestore' && resourceName) {
                    provisionResult = await createFirestoreDatabase(resourceName, targetRegion);
                    finalConnectionString = provisionResult.connectionString;
                } else if (type === 'cloud-spanner' && resourceName) {
                    provisionResult = await createSpannerInstance(resourceName, targetRegion, {
                        nodes: metadata?.nodes,
                        processingUnits: metadata?.processingUnits,
                        labels
                    });
                    finalConnectionString = provisionResult.connectionString;
                } else if (type === 'alloydb' && resourceName) {
                    const vpcNetwork = project.vpcNetwork || 'default';
                    // Step 1: Create Cluster
                    const clusterResult = await createAlloyDbCluster(resourceName, targetRegion, vpcNetwork, labels);
                    operationName = clusterResult.operationName;

                    // Deriving initial connection string for AlloyDB (IAM Based)
                    const gcpProjId = config.gcp.projectId || process.env.GCP_PROJECT_ID || '';
                    finalConnectionString = `postgresql://deployify-sa@/${project.slug}?host=/cloudsql/${gcpProjId}:${targetRegion}:${resourceName}-primary&enable_iam_auth=true`;

                    provisionResult = { operationName, connectionString: finalConnectionString };
                } else if (type === 'bigquery' && resourceName) {
                    const bqResult = await createBigQueryDataset(resourceName, targetRegion, labels);
                    finalConnectionString = bqResult.connectionString;
                    provisionResult = { connectionString: finalConnectionString, operationName: undefined };
                } else if (type === 'neon' || type === 'supabase') {
                    const { provisionExternalConnector } = await import('@/lib/gcp/external-sync');
                    provisionResult = await provisionExternalConnector(id, name, type, targetRegion, { ...metadata, providerApiKey, dbPassword });
                    finalConnectionString = provisionResult.connectionString;

                    // Merge external-specific metadata (like neonProjectId or supabaseId)
                    if (provisionResult.metadata) {
                        metadata = { ...metadata, ...provisionResult.metadata };
                    }
                }
                operationName = provisionResult?.operationName;

                // Only a real provision earns a server-owned resourceName. Types that fall
                // through the dispatch above (mongodb-atlas, planetscale, generic, ...) make no
                // GCP call, so they must not claim a GCP resource name.
                if (!provisionResult) {
                    console.warn(`[Storage] No provisioner for type "${type}"; not recording a GCP resourceName for connector "${name}".`);
                    resourceName = undefined;
                }
            } catch (error) {
                console.error('Provisioning failed:', error);
                return NextResponse.json({ error: `Provisioning failed: ${error instanceof Error ? error.message : 'Unknown error'}` }, { status: 500 });
            }
        }

        if (finalConnectionString) {
            // Store connection string in GCP Secret Manager
            const secretId = `deployify-${id}-${storageId}-conn`;
            connectionStringSecretId = await upsertSecret(secretId, finalConnectionString);
        }

        if (providerApiKey) {
            // Store provider API key in GCP Secret Manager
            const apiKeySecretId = `deployify-${id}-${storageId}-apikey`;
            providerApiKeySecretId = await upsertSecret(apiKeySecretId, providerApiKey);
        }

        // Clean metadata of sensitive items before persistence
        if (metadata) {
            delete metadata.providerApiKey;
            delete metadata.dbPassword;
        }

        const newStorageConfig: StorageConfig = {
            id: storageId,
            type,
            name,
            status,
            environment,
            envKey,
            connectionStringSecretId,
            providerApiKeySecretId,
            providerProjectId,
            branchingSettings,
            autoMigration,
            migrationCommand,
            autoMaintenanceWindow,
            metadata: {
                ...(metadata || {}),
                provisioned: provision,
                autoSync,
                secretOnly,
                region: region || project.region || 'us-central1',
                operationName,
                resourceName,
            },
            createdAt: new Date(),
            updatedAt: new Date(),
        };

        // The resource was just created, so older connectors with this name point at nothing.
        const claim = resourceName ? claimKey(type, resourceName, newStorageConfig.metadata?.region as string) : null;
        const storageConfigs = claim
            ? withoutClaim(project.storageConfigs || [], claim, project.region)
            : [...(project.storageConfigs || [])];
        if (claim) await recordClaim(id, newStorageConfig, project.region);
        storageConfigs.push(newStorageConfig);

        // Initial Synchronization for External Connectors with autoSync enabled
        if (autoSync && (type === 'supabase' || type === 'mongodb-atlas' || type === 'planetscale' || type === 'neon')) {
            try {
                const { syncExternalConnector } = await import('@/lib/gcp/external-sync');
                // Temporarily add providerApiKey for sync if provided in request
                const configForSync = { ...newStorageConfig };
                if (providerApiKey) {
                    configForSync.metadata = { ...configForSync.metadata, providerApiKey };
                }

                const syncResult = await syncExternalConnector(id, configForSync);
                if (syncResult.success) {
                    newStorageConfig.status = 'active';
                    newStorageConfig.lastSyncedAt = syncResult.lastSyncedAt;
                    newStorageConfig.updatedAt = new Date();
                    if (syncResult.firewallSynced) {
                        newStorageConfig.metadata = {
                            ...newStorageConfig.metadata,
                            firewallSynced: true,
                            lastFirewallSyncAt: syncResult.lastSyncedAt
                        };
                    }
                }
            } catch (e) {
                console.error(`Initial sync failed for ${name}:`, e);
            }
        }

        await updateProject(id, { storageConfigs });

        await logAuditEvent(
            project.teamId || null,
            session.user.id,
            'storage.created',
            {
                projectId: project.id,
                storageName: name,
                storageType: type,
                storageId: newStorageConfig.id
            }
        );

        return NextResponse.json({
            success: true,
            storageConfig: toPublicStorageConfig(newStorageConfig),
        });
    } catch (error) {
        console.error('Failed to add storage config:', error);
        return NextResponse.json({ error: 'Failed to add storage configuration' }, { status: 500 });
    }
}

// DELETE - Delete a storage configuration
export async function DELETE(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const access = await checkProjectAccess(session.user.id, id);

        if (!access.allowed) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        if (access.role === 'viewer') {
            return NextResponse.json({ error: 'Forbidden: Viewers cannot manage storage' }, { status: 403 });
        }

        const { project } = access;
        const { searchParams } = new URL(request.url);
        const storageId = searchParams.get('storageId');
        const deleteResource = searchParams.get('deleteResource') === 'true';

        if (!storageId) {
            return NextResponse.json({ error: 'Storage ID is required' }, { status: 400 });
        }

        const storageConfigs = project.storageConfigs || [];
        const storageConfig = storageConfigs.find((s: StorageConfig) => s.id === storageId);

        if (!storageConfig) {
            return NextResponse.json({ error: 'Storage configuration not found' }, { status: 404 });
        }

        // Set once the cloud resource is really gone.
        let deletedClaim: string | null = null;

        // 1. Delete actual GCP Resource if requested and provisioned
        if (deleteResource && storageConfig.metadata?.provisioned) {
            try {
                // SECURITY: display-name fallback removed - a PATCH could otherwise point this
                // delete at another tenant's instance.
                const resourceName = resolveManagedResourceName(storageConfig);
                if (!resourceName) {
                    throw new Error(UNBOUND_RESOURCE_ERROR);
                }
                const region = (storageConfig.metadata?.region as string) || project.region || 'us-central1';

                if (storageConfig.type.includes('cloud-sql')) {
                    await deleteCloudSqlInstance(resourceName);
                } else if (storageConfig.type === 'alloydb') {
                    await deleteAlloyDbInstance(resourceName, `${resourceName}-primary`, region);
                    await deleteAlloyDbCluster(resourceName, region);
                } else if (storageConfig.type === 'memorystore-redis') {
                    await deleteMemorystoreInstance(resourceName, region);
                } else if (storageConfig.type === 'firestore') {
                    await deleteFirestoreDatabase(resourceName);
                } else if (storageConfig.type === 'cloud-spanner') {
                    await deleteSpannerInstance(resourceName);
                } else if (storageConfig.type === 'bigquery') {
                    await deleteBigQueryDataset(resourceName);
                }
                deletedClaim = claimKey(storageConfig.type, resourceName, region);
                if (deletedClaim) await dropClaim(id, deletedClaim);
            } catch (error) {
                const msg = error instanceof Error ? error.message : String(error);

                // An UNBOUND connector means we do not know WHICH GCP resource this is.
                // Proceeding would delete the Firestore doc, the secret and the UI row while
                // leaving a live, still-billing instance with nothing left to manage it.
                // Refuse instead, and tell the user how to proceed.
                if (msg === UNBOUND_RESOURCE_ERROR) {
                    console.error(`[Storage] Refusing to delete connector ${storageId}: not bound to a known GCP resource.`);
                    return NextResponse.json({
                        error: 'This connector is not bound to a Deployify-provisioned resource, so the cloud resource cannot be identified. Run Sync to adopt it, or delete the connector without "also destroy the resource" and remove the resource manually.',
                        code: 'UNBOUND_RESOURCE'
                    }, { status: 409 });
                }

                // A genuine GCP failure (already deleted, transient API error) still falls
                // through to local cleanup, as before.
                console.error('Failed to delete GCP resource:', error);
            }
        }

        // 2. Delete from Secret Manager if applicable.
        // Both secrets, not just the connection string: the provider API key
        // (`-apikey`, written at creation for neon/supabase/planetscale) was never cleaned
        // up, leaving a live third-party credential in Secret Manager with no connector
        // referencing it. Failures are logged, not fatal — the connector must still be
        // removable if Secret Manager is unavailable.
        if (storageConfig.connectionStringSecretId) {
            try {
                await deleteSecret(`deployify-${id}-${storageId}-conn`);
            } catch (e) {
                console.error(`[Storage] Failed to delete connection secret for ${storageId}:`, e);
            }
        }
        if (storageConfig.providerApiKeySecretId) {
            try {
                await deleteSecret(`deployify-${id}-${storageId}-apikey`);
            } catch (e) {
                console.error(`[Storage] Failed to delete provider API key secret for ${storageId}:`, e);
            }
        }

        // 3. Remove from Project in Firestore
        let filteredConfigs = storageConfigs.filter((s: StorageConfig) => s.id !== storageId);
        // Clones of this connector must not keep a claim on a name somebody else can use next.
        if (deletedClaim) filteredConfigs = withoutClaim(filteredConfigs, deletedClaim, project.region);
        await updateProject(id, { storageConfigs: filteredConfigs });

        await logAuditEvent(
            project.teamId || null,
            session.user.id,
            'storage.deleted',
            {
                projectId: project.id,
                storageId: storageId,
                storageName: storageConfig.name
            }
        );

        return NextResponse.json({ success: true, message: 'Storage configuration deleted' });
    } catch (error) {
        console.error('Failed to delete storage config:', error);
        return NextResponse.json({ error: 'Failed to delete storage configuration' }, { status: 500 });
    }
}

// PATCH - Update an existing storage configuration
export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const { id } = await params;
        const access = await checkProjectAccess(session.user.id, id);

        if (!access.allowed) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        if (access.role === 'viewer') {
            return NextResponse.json({ error: 'Forbidden: Viewers cannot manage storage' }, { status: 403 });
        }

        const { project } = access;
        const body = await request.json();
        const { storageId, type, name, environment, connectionString, envKey, branchingSettings, autoMigration, migrationCommand, providerApiKey, connectionPoolerEnabled, providerProjectId, autoMaintenanceWindow } = body;
        const metadata = sanitizeClientMetadata(body.metadata, `PATCH project ${id} storage ${body.storageId}`);
        const secretOnly = body.secretOnly !== undefined ? body.secretOnly : metadata?.secretOnly;

        if (!storageId) {
            return NextResponse.json({ error: 'Storage ID is required' }, { status: 400 });
        }

        const storageConfigs = project.storageConfigs || [];
        const index = storageConfigs.findIndex((s: StorageConfig) => s.id === storageId);

        if (index === -1) {
            return NextResponse.json({ error: 'Storage configuration not found' }, { status: 404 });
        }

        const storage = storageConfigs[index];

        const inputError = validateConnectorInput({ metadata, providerProjectId, branchingSettings }, storage);
        if (inputError) {
            return NextResponse.json({ error: inputError }, { status: 400 });
        }

        // A provisioned resource cannot move region through a settings edit, and the stored
        // region is part of the address of every later call. Keep the one it was created in.
        if (metadata && storage.metadata?.resourceName && storage.metadata?.region) {
            delete metadata.region;
        }

        // The type decides which GCP API resourceName and replica names are sent to. Changing
        // it on a connector that has them would aim, say, a BigQuery dataset's name at the
        // Cloud SQL API, where it may belong to someone else.
        if (type && type !== storage.type && resourceFamily(type) !== resourceFamily(storage.type)) {
            const replicas = storage.metadata?.replicas;
            const isBound = Boolean(storage.metadata?.provisioned)
                || Boolean(resolveManagedResourceName(storage))
                || (Array.isArray(replicas) && replicas.length > 0);
            if (isBound) {
                return NextResponse.json({
                    error: 'The type of a provisioned connector cannot be changed. Add a new connector instead.'
                }, { status: 400 });
            }
        }

        let connectionStringSecretId = storage.connectionStringSecretId;
        let providerApiKeySecretId = storage.providerApiKeySecretId;
        let operationName = storage.metadata?.operationName;
        let status = storage.status;

        if (connectionString) {
            // Update connection string in GCP Secret Manager
            const secretId = `deployify-${id}-${storageId}-conn`;
            connectionStringSecretId = await upsertSecret(secretId, connectionString);
        }

        if (providerApiKey) {
            // Update provider API key in GCP Secret Manager
            const apiKeySecretId = `deployify-${id}-${storageId}-apikey`;
            providerApiKeySecretId = await upsertSecret(apiKeySecretId, providerApiKey);
        }

        // Clean metadata of sensitive items before persistence
        if (metadata) {
            delete metadata.providerApiKey;
            delete metadata.dbPassword;
        }

        // Handle Scaling (GCP Resource Update)
        // Connectors without a bound resource (mongodb-atlas, planetscale, older ones) have
        // nothing to scale, but their settings must still be editable.
        const resourceName = resolveManagedResourceName(storage);
        if (storage.metadata?.provisioned && metadata && !resourceName) {
            console.warn(`[Storage] ${storageId} is not bound to a provisioned resource; saving settings without scaling.`);
        }
        if (storage.metadata?.provisioned && metadata && resourceName) {
            const region = (storage.metadata?.region as string) || project.region || 'us-central1';

            // Same gate as POST, minus the quota: scaling never adds an instance. Resubmitting
            // the tier already stored on this config is always allowed, so adopted instances
            // whose real tier is off-allowlist keep working.
            const gate = await checkStorageProvisionGate({
                ownerUserId: project.userId,
                storageType: storage.type,
                requestedTier: metadata.tier,
                currentTier: storage.metadata?.tier,
                requestedHighAvailability: metadata.highAvailability,
                requestedSize: metadata,
                currentSize: storage.metadata,
                createsNewInstance: false,
            });
            if (gate.blocked) {
                return NextResponse.json({ error: gate.message }, { status: gate.status || 400 });
            }

            try {
                if (storage.type.includes('cloud-sql')) {
                    const hasTierChange = metadata.tier && metadata.tier !== storage.metadata?.tier;
                    const hasHAChange = metadata.highAvailability !== undefined && metadata.highAvailability !== storage.metadata?.highAvailability;
                    const hasPITRChange = metadata.pitrEnabled !== undefined && metadata.pitrEnabled !== storage.metadata?.pitrEnabled;
                    const hasPoolingChange = connectionPoolerEnabled !== undefined && connectionPoolerEnabled !== storage.metadata?.connectionPoolerEnabled;

                    if (hasTierChange || hasHAChange || hasPITRChange || hasPoolingChange) {
                        operationName = await updateCloudSqlSettings(resourceName, {
                            tier: metadata.tier,
                            highAvailability: metadata.highAvailability,
                            pitrEnabled: metadata.pitrEnabled,
                            connectionPoolerEnabled: connectionPoolerEnabled !== undefined ? connectionPoolerEnabled : (storage.metadata?.connectionPoolerEnabled as boolean)
                        });
                        status = 'provisioning';
                    }
                } else if (storage.type === 'memorystore-redis' && metadata.memorySizeGb && metadata.memorySizeGb !== storage.metadata?.memorySizeGb) {
                    operationName = await updateMemorystoreSize(resourceName, region, metadata.memorySizeGb);
                    status = 'provisioning';
                }
            } catch (e) {
                console.error('Failed to trigger resource scaling:', e);
                // Continue with local metadata update, but log error
            }
        }

        // Check if autoSync was just enabled or if credentials changed
        const wasAutoSyncEnabled = (metadata?.autoSync || body.autoSync) && !storage.metadata?.autoSync;
        const isExternal = (type || storage.type) === 'supabase' || (type || storage.type) === 'mongodb-atlas' || (type || storage.type) === 'planetscale' || (type || storage.type) === 'neon';

        const updatedStorageConfig: StorageConfig = {
            ...storage,
            type: type || storage.type,
            name: name || storage.name,
            status,
            environment: environment || storage.environment,
            envKey: envKey !== undefined ? envKey : storage.envKey,
            connectionStringSecretId,
            providerApiKeySecretId,
            providerProjectId: providerProjectId !== undefined ? providerProjectId : storage.providerProjectId,
            branchingSettings: branchingSettings || storage.branchingSettings,
            autoMigration: autoMigration !== undefined ? autoMigration : storage.autoMigration,
            migrationCommand: migrationCommand !== undefined ? migrationCommand : storage.migrationCommand,
            autoMaintenanceWindow: autoMaintenanceWindow !== undefined ? autoMaintenanceWindow : storage.autoMaintenanceWindow,
            metadata: {
                ...(storage.metadata || {}),
                ...(metadata || {}),
                secretOnly: secretOnly !== undefined ? secretOnly : storage.metadata?.secretOnly,
                connectionPoolerEnabled: connectionPoolerEnabled !== undefined ? connectionPoolerEnabled : storage.metadata?.connectionPoolerEnabled,
                operationName
            },
            updatedAt: new Date(),
        };

        if (isExternal && (wasAutoSyncEnabled || (updatedStorageConfig.metadata?.autoSync && metadata?.providerApiKey))) {
            try {
                const { syncExternalConnector } = await import('@/lib/gcp/external-sync');
                const syncResult = await syncExternalConnector(id, updatedStorageConfig);
                if (syncResult.success) {
                    updatedStorageConfig.status = 'active';
                    updatedStorageConfig.lastSyncedAt = syncResult.lastSyncedAt;
                    updatedStorageConfig.updatedAt = new Date();
                    if (syncResult.firewallSynced) {
                        updatedStorageConfig.metadata = {
                            ...updatedStorageConfig.metadata,
                            firewallSynced: true,
                            lastFirewallSyncAt: syncResult.lastSyncedAt
                        };
                    }
                }
            } catch (e) {
                console.error(`Update sync failed for ${name || storage.name}:`, e);
            }
        }

        storageConfigs[index] = updatedStorageConfig;

        await updateProject(id, { storageConfigs });

        await logAuditEvent(
            project.teamId || null,
            session.user.id,
            'storage.updated',
            {
                projectId: project.id,
                storageName: updatedStorageConfig.name,
                storageId: storageId
            }
        );

        return NextResponse.json({
            success: true,
            storageConfig: toPublicStorageConfig(updatedStorageConfig),
        });
    } catch (error) {
        console.error('Failed to update storage config:', error);
        return NextResponse.json({ error: 'Failed to update storage configuration' }, { status: 500 });
    }
}

// PATCH - Scale an existing storage configuration (internal helper for scaling logic)
// We extend the existing PATCH handler to also support scaling metadata updates.

import { config } from '@/lib/config';
import { getGcpAccessToken } from './auth';
import type { Project, StorageConfig } from '@/types';
import { gcpPath, isSafeGcpSegment } from '@/lib/gcp/path';

/**
 * Ownership guard for shared-GCP-project resources.
 *
 * All tenants' managed databases live in ONE shared GCP project
 * (config.gcp.projectId) and instance names carry no tenant prefix, so a
 * caller-supplied resourceId can never be trusted just because the caller
 * proved access to some Deployify project they own.
 *
 * This module answers: "is <resourceId> claimed by <project>?"
 */

export type OwnershipVia =
    | 'mock'
    | 'disabled'
    | 'storage-config'
    | 'registered-provider-project'
    | 'gcp-label';

export type OwnershipResult =
    | { owned: true; via: OwnershipVia }
    | { owned: false; reason: string };

/**
 * GCP namespace a connector type's resource lives in. Null for types whose resource is not
 * in the shared GCP project at all (neon, supabase, planetscale, mongodb-atlas, generic).
 *
 * Names are only unique within a family: owning a BigQuery dataset called `prod-db` says
 * nothing about the Cloud SQL instance called `prod-db`.
 */
export type ResourceFamily =
    | 'cloud-sql'
    | 'alloydb'
    | 'memorystore-redis'
    | 'firestore'
    | 'bigquery'
    | 'cloud-spanner';

export function resourceFamily(type: string | null | undefined): ResourceFamily | null {
    if (!type) return null;
    if (type.includes('cloud-sql')) return 'cloud-sql';
    switch (type) {
        case 'alloydb':
        case 'memorystore-redis':
        case 'firestore':
        case 'bigquery':
        case 'cloud-spanner':
            return type;
        default:
            return null;
    }
}

/**
 * External replicas (neon, supabase, ...) are recorded with the connection string and the
 * display name the user typed. They are not GCP resources, so that name must never reach a
 * GCP call or count as an owned instance.
 */
export function isExternalReplica(
    storageType: string,
    replica: { connectionString?: unknown } | null | undefined
): boolean {
    return resourceFamily(storageType) !== 'cloud-sql' || Boolean(replica?.connectionString);
}

/** Same sanitizer syncResourceLabels() uses when it writes deployify-project-id. */
export function sanitizeLabel(val: string): string {
    return val.toLowerCase().replace(/[^a-z0-9_-]/g, '-').substring(0, 63);
}

/**
 * The GCP resource this connector actually owns.
 *
 * SECURITY: this deliberately does NOT fall back to `storage.name`. That field is
 * free text from the request body with no uniqueness or namespacing, so falling back
 * to it let a tenant self-grant ownership of any resource by naming a connector after
 * it ("Victim Prod DB" -> victim-prod-db) and then reclaiming it. `metadata.resourceName`
 * is a SERVER_OWNED_METADATA_KEY written by provisioning, and is stripped from request
 * bodies by sanitizeClientMetadata.
 *
 * A connector with no server-written resourceName contributes nothing to the owned set;
 * ownership then has to come from the live deployify-project-id label, which is the
 * fail-safe direction.
 */
function baseResourceName(storage: StorageConfig): string {
    const recorded = storage.metadata?.resourceName;
    return typeof recorded === 'string' ? recorded.trim() : '';
}

/**
 * Resolve the GCP resource a connector may act on, for code paths that MUTATE or DELETE
 * real infrastructure (replica creation, regional migration, resource deletion).
 *
 * Returns null when the connector carries no server-written resourceName. Callers must
 * refuse rather than fall back to `storage.name`: that fallback is what let a tenant point
 * these operations at another tenant's instance by naming a connector after it.
 */
export function resolveManagedResourceName(storage: StorageConfig): string | null {
    const recorded = storage.metadata?.resourceName;
    const name = typeof recorded === 'string' ? recorded.trim() : '';
    return name || null;
}

/**
 * VERIFIED ADOPTION for connectors that predate server-written resourceName.
 *
 * Two populations were left refusing every infrastructure operation once ownership stopped
 * being derived from the display name: connectors created by adopting an existing instance,
 * and connectors created before provisioning recorded the name. Both are legitimate.
 *
 * This resolves the candidate name the old code would have guessed, then ASKS GCP who owns
 * it. Adoption succeeds only when the live resource carries THIS project's
 * `deployify-project-id` label.
 *
 * An unlabelled resource is refused. "No label" does not mean "no owner": labels are only
 * written by a later sync, so every freshly provisioned instance is unlabelled for a while,
 * and the candidate comes from a display name anyone can type. Those need a person to
 * confirm ownership - see scripts/backfill-resource-names.ts --approve.
 *
 * Returns the adopted name so the caller can persist it, or null to keep refusing.
 */
export async function tryAdoptResourceName(
    project: Pick<Project, 'id'>,
    storage: StorageConfig,
    fetchLabel: (resourceName: string) => Promise<string | null>
): Promise<string | null> {
    if (resolveManagedResourceName(storage)) {
        return null; // already bound; nothing to adopt
    }
    if (process.env.STORAGE_ADOPTION_ENABLED === 'false') {
        return null;
    }

    // Trim BEFORE slugifying: '   ' would otherwise become '-', which is truthy and would
    // send a garbage resource name to GCP. Require at least one alphanumeric character.
    const candidate = (storage.name || '').trim().toLowerCase().replace(/\s+/g, '-');
    if (!candidate || !/[a-z0-9]/.test(candidate)) {
        return null;
    }

    let label: string | null;
    try {
        label = await fetchLabel(candidate);
    } catch (e) {
        console.warn(`[Adoption] Could not read ownership label for ${candidate}:`, e);
        return null;
    }

    if (!label || label !== sanitizeLabel(project.id)) {
        console.error(
            `[Adoption] Refusing to adopt ${candidate} for project ${project.id}: ` +
            (label ? `it is labelled for ${label}.` : 'no ownership label could be read.')
        );
        return null;
    }

    console.warn(
        `[Adoption] Adopting ${candidate} for project ${project.id} (label matches). ` +
        `Recording it as metadata.resourceName.`
    );
    return candidate;
}

/**
 * Convenience wrapper: adopt using the real GCP label lookup.
 *
 * `storageType` is the connector type; it is mapped to the resource family the label
 * fetcher understands. Returns the adopted resource name, or null to keep refusing.
 */
export async function adoptResourceNameFromGcp(
    project: Pick<Project, 'id' | 'region'>,
    storage: StorageConfig
): Promise<string | null> {
    const family = storage.type.includes('cloud-sql')
        ? 'cloud-sql'
        : storage.type === 'memorystore-redis'
            ? 'memorystore-redis'
            : storage.type === 'bigquery'
                ? 'bigquery'
                : storage.type === 'cloud-spanner'
                    ? 'cloud-spanner'
                    : null;

    // Only families whose labels we can actually read can be adopted safely.
    if (!family) return null;

    // Always the platform's own project. The adopted name is only ever used there, so a label
    // read from anywhere else proves nothing: storage.providerProjectId is typed by the tenant,
    // who can label an instance of the same name in a project they control.
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
    if (!gcpProjectId) return null;

    const region = (storage.metadata?.region as string) || project.region || null;

    return tryAdoptResourceName(project, storage, (candidate) =>
        fetchDeployifyProjectLabel(family, candidate, region, gcpProjectId)
    );
}

/**
 * Like resolveManagedResourceName but throws instead of returning null.
 *
 * For the many handlers that interpolate the result straight into a GCP API call. Every one
 * of them already sits inside a try/catch that returns an error response, so throwing turns
 * "act on whatever instance this display name happens to match" into a clean failure.
 */
export function requireManagedResourceName(storage: StorageConfig): string {
    const name = resolveManagedResourceName(storage);
    if (!name) {
        throw new Error(UNBOUND_RESOURCE_ERROR);
    }
    return name;
}

/** Standard refusal for the callers above. */
export const UNBOUND_RESOURCE_ERROR =
    'This connector is not bound to a Deployify-provisioned resource. Re-provision it before running infrastructure operations.';

/**
 * Every GCP resource name this Deployify project is allowed to touch, derived
 * from its own storageConfigs. Pure + synchronous so it is unit-testable.
 *
 * Pass `family` whenever the answer gates an action on a specific kind of resource.
 */
export function resolveOwnedResourceNames(project: Project, family?: ResourceFamily): Set<string> {
    const owned = new Set<string>();

    for (const storage of project.storageConfigs || []) {
        const storageFamily = resourceFamily(storage.type);
        if (!storageFamily || (family && storageFamily !== family)) continue;

        const base = baseResourceName(storage);
        if (!base) continue;

        owned.add(base);

        // Region migration targets: migrateInstanceToRegion() names them
        // `${instanceName}-${targetRegion}` (or `${instanceName}-migrated` in MOCK_DB).
        owned.add(`${base}-migrated`);

        // An instance superseded by a regional migration is still running and still ours -
        // it must stay reclaimable, or it bills forever with nothing able to delete it.
        const superseded = storage.metadata?.supersededResourceName;
        if (typeof superseded === 'string' && superseded.trim()) {
            owned.add(superseded.trim());
        }

        // metadata.region is client-writable, so only a real region shape may extend the
        // name: `acme` + region `prod-db` must not add up to someone else's `acme-prod-db`.
        const region = (storage.metadata?.region as string) || project.region;
        if (region && GCP_REGION_SHAPE.test(region)) owned.add(`${base}-${region}`);

        // Read replicas: replica/route.ts names them `${master}-replica-${suffix}`
        // and records them under metadata.replicas.
        const replicas = (storage.metadata?.replicas as Array<{ name?: string; connectionString?: string }> | undefined) || [];
        for (const replica of replicas) {
            if (replica?.name && !isExternalReplica(storage.type, replica)) {
                owned.add(replica.name.toLowerCase().replace(/\s+/g, '-'));
            }
        }
    }

    return owned;
}

const GCP_REGION_SHAPE = /^[a-z]{2,}-[a-z]+\d{1,2}$/;

/** Owns a resource of this specific kind. A type with no GCP family is never owned. */
function ownsResource(project: Project, resourceType: string, resourceId: string): boolean {
    const family = resourceFamily(resourceType);
    return family !== null && resolveOwnedResourceNames(project, family).has(resourceId);
}

/** GCP project ids this Deployify project has registered as bring-your-own. */
export function resolveRegisteredProviderProjects(project: Project): Set<string> {
    const registered = new Set<string>();
    for (const storage of project.storageConfigs || []) {
        if (storage.providerProjectId) registered.add(storage.providerProjectId);
    }
    return registered;
}

/** Reads the live deployify-project-id label. Returns null when unknown/unreadable. */
export async function fetchDeployifyProjectLabel(
    resourceType: string,
    resourceId: string,
    region: string | null,
    gcpProjectId: string
): Promise<string | null> {
    // A name that is not one plain path segment cannot be a real resource, and must not be
    // able to steer this lookup at a different one.
    if (![resourceId, gcpProjectId, region || 'none'].every(isSafeGcpSegment)) return null;

    const accessToken = await getGcpAccessToken();

    if (resourceType === 'cloud-sql') {
        const res = await fetch(
            `https://sqladmin.googleapis.com/v1/${gcpPath`projects/${gcpProjectId}`}/instances/${encodeURIComponent(resourceId)}`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!res.ok) return null;
        const data = await res.json();
        return (data?.settings?.userLabels?.['deployify-project-id'] as string) || null;
    }

    if (resourceType === 'memorystore-redis') {
        if (!region) return null;
        const name = `${gcpPath`projects/${gcpProjectId}/locations/${region}`}/instances/${encodeURIComponent(resourceId)}`;
        const res = await fetch(`https://redis.googleapis.com/v1/${name}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) return null;
        const data = await res.json();
        return (data?.labels?.['deployify-project-id'] as string) || null;
    }

    if (resourceType === 'bigquery') {
        const res = await fetch(
            `https://bigquery.googleapis.com/bigquery/v2/${gcpPath`projects/${gcpProjectId}`}/datasets/${encodeURIComponent(resourceId)}`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!res.ok) return null;
        const data = await res.json();
        return (data?.labels?.['deployify-project-id'] as string) || null;
    }

    if (resourceType === 'cloud-spanner') {
        const name = `${gcpPath`projects/${gcpProjectId}`}/instances/${encodeURIComponent(resourceId)}`;
        const res = await fetch(`https://spanner.googleapis.com/v1/${name}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) return null;
        const data = await res.json();
        return (data?.labels?.['deployify-project-id'] as string) || null;
    }

    // Firestore databases expose no userLabels on the v1 API -> no label path.
    return null;
}

/**
 * Authoritative check for DELETE /api/gcp/discover.
 *
 * Modes via GCP_RECLAIM_OWNERSHIP_MODE:
 *   'enforce' (default) - deny unproven ownership
 *   'audit'             - log the would-be denial, then allow (break-glass soak only)
 *   'off'               - pre-fix behaviour (break-glass only)
 */
export async function checkResourceOwnership(
    project: Project,
    resourceType: string,
    resourceId: string,
    region: string | null,
    requestedGcpProjectId: string | null
): Promise<OwnershipResult> {
    if (process.env.MOCK_DB === 'true') {
        return { owned: true, via: 'mock' };
    }
    if (process.env.GCP_RECLAIM_OWNERSHIP_MODE === 'off') {
        return { owned: true, via: 'disabled' };
    }

    const platformProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
    const targetGcpProjectId = requestedGcpProjectId || platformProjectId;

    // Defence in depth for the orphan-purge path (defect product-ux-6). A resource
    // backing a registered connector is IN USE: this endpoint is for leftovers, while
    // tearing down a connector's own instance goes through
    // DELETE /api/projects/[id]/storage, which also cleans up the Firestore document,
    // the Secret Manager entry and the injected env vars.
    //
    // OPT-IN (GCP_RECLAIM_INUSE_GUARD=enforce). Default is today's behaviour, because
    // today a registered name is exactly what GRANTS the delete ('storage-config'
    // below). Checked before the bring-your-own shortcut, which would otherwise wave
    // through the entire GCP project.
    if (process.env.GCP_RECLAIM_INUSE_GUARD === 'enforce' && ownsResource(project, resourceType, resourceId)) {
        return {
            owned: false,
            reason: `Resource ${resourceId} is in use by a storage connector on this project. Delete the connector from Storage instead.`,
        };
    }

    // Never let a tenant reclaim the platform's own control-plane Firestore.
    if (resourceType === 'firestore' && (resourceId === '(default)' || resourceId === 'default')) {
        return { owned: false, reason: 'The default Firestore database cannot be reclaimed' };
    }

    // Bring-your-own GCP project: the tenant owns the whole project, but only
    // if THIS Deployify project actually registered it on a connector.
    if (targetGcpProjectId && targetGcpProjectId !== platformProjectId) {
        if (!resolveRegisteredProviderProjects(project).has(targetGcpProjectId)) {
            return {
                owned: false,
                reason: `GCP project ${targetGcpProjectId} is not registered on this Deployify project`,
            };
        }
        // SECURITY: registering a providerProjectId is an unvalidated request-body field -
        // it proves nothing about who controls that GCP project. It is therefore a
        // precondition, not a grant: the individual resource must still be one this
        // project provisioned. Set GCP_BYO_PROJECT_BLANKET_OWNERSHIP=true to restore the
        // previous whole-project grant.
        if (process.env.GCP_BYO_PROJECT_BLANKET_OWNERSHIP === 'true') {
            return { owned: true, via: 'registered-provider-project' };
        }
    }

    // Shared platform project: the resource must be claimed by this project.
    if (ownsResource(project, resourceType, resourceId)) {
        return { owned: true, via: 'storage-config' };
    }

    if (process.env.GCP_RECLAIM_LABEL_FALLBACK !== 'false' && targetGcpProjectId) {
        try {
            const label = await fetchDeployifyProjectLabel(resourceType, resourceId, region, targetGcpProjectId);
            if (label && label === sanitizeLabel(project.id)) {
                return { owned: true, via: 'gcp-label' };
            }
        } catch (e) {
            console.warn(`[ReclaimGuard] Label lookup failed for ${resourceType}/${resourceId}:`, e);
        }
    }

    return {
        owned: false,
        reason: `Resource ${resourceId} is not owned by this project`,
    };
}

/**
 * Filter for GET /api/gcp/discover.
 *
 * DEFAULT IS TODAY'S BEHAVIOUR (returns everything) because narrowing the list
 * changes what the import / orphan-purge UI can see. Opt in with
 * GCP_DISCOVERY_SCOPE=owned once the label backfill has soaked.
 * Only narrows inside the SHARED platform project; a bring-your-own project is
 * returned whole.
 */
export function isDiscoveryVisible(
    project: Project,
    resource: { id: string; type: string; metadata?: Record<string, string | number | boolean | undefined> },
    targetGcpProjectId: string | null
): boolean {
    if (process.env.MOCK_DB === 'true') return true;
    // GCP_DISCOVERY_SCOPE=all restores the previous unscoped listing.
    if (process.env.GCP_DISCOVERY_SCOPE === 'all') return true;

    // Non-GCP connectors are already scoped by this project's own API keys.
    if (resource.type === 'supabase' || resource.type === 'neon' || resource.type === 'mongodb-atlas') {
        return true;
    }

    const owner = resource.metadata?.deployifyProjectId;
    if (owner && owner !== sanitizeLabel(project.id) && !ownsResource(project, resource.type, resource.id)) {
        // Provably someone else's - hide it, whichever GCP project was asked for.
        return false;
    }

    const platformProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
    if (targetGcpProjectId && targetGcpProjectId !== platformProjectId) return true;

    if (ownsResource(project, resource.type, resource.id) || owner) return true;

    // Unlabelled: either a legacy resource predating ownership labels, or a genuine orphan.
    // Orphan purge is the reason this endpoint exists, so keep these visible. They are still
    // protected from deletion by checkResourceOwnership().
    return true;
}

import { config } from '@/lib/config';
import type { Project, StorageConfig } from '@/types';
import { resolveOwnedResourceNames } from './resource-ownership';

/**
 * Where the platform's own GCP access token may be sent as a database password.
 *
 * IAM database auth (`enable_iam_auth=true`) works by handing the server a live access
 * token for the platform service account. The connection string is supplied by the tenant,
 * so without this check a tenant could point it at a server they run
 * (`postgresql://x@evil.example/db?enable_iam_auth=true`) and simply read the token off
 * the wire. That token controls the one GCP project every tenant shares.
 *
 * Every IAM connection string Deployify generates goes through the Cloud SQL unix socket
 * (`?host=/cloudsql/<project>:<region>:<instance>`), which can only ever reach a real
 * Cloud SQL instance, so that is the only target allowed by default.
 */

const CLOUD_SQL_SOCKET = /^\/cloudsql\/[a-z0-9.:-]+:[a-z0-9-]+:[a-z0-9-]+$/i;

export class UntrustedIamTargetError extends Error {
    constructor(
        message = 'IAM database authentication is only supported through the Cloud SQL socket ' +
            '(?host=/cloudsql/project:region:instance). Use a username and password for other hosts.'
    ) {
        super(message);
        this.name = 'UntrustedIamTargetError';
    }
}

/** Hosts an operator has explicitly vouched for, e.g. a private Cloud SQL IP. Empty by default. */
function operatorTrustedHosts(): Set<string> {
    return new Set(
        (process.env.IAM_DB_TRUSTED_HOSTS || '')
            .split(',')
            .map((h) => h.trim().toLowerCase())
            .filter(Boolean)
    );
}

/**
 * Parse a database connection string, including the ones Deployify generates.
 *
 * Those have no host before the path (`postgresql://deployify-sa@/app?host=/cloudsql/...`).
 * `new URL()` rejects that shape, so a stand-in host is inserted first; the real target is
 * the `host` parameter. Throws on anything else that is not a URL.
 */
export function parseIamConnectionString(connectionString: string): URL {
    return new URL(connectionString.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/?#@]*@)(?=\/)/i, '$1localhost'));
}

/**
 * True only when the driver will connect to a Cloud SQL socket (or an operator-listed host).
 *
 * Mirrors how the callers build their driver config: the `host` query parameter wins, and
 * the URL hostname is used only when that parameter is absent.
 */
export function isTrustedIamTarget(connectionString: string): boolean {
    let url: URL;
    try {
        url = parseIamConnectionString(connectionString);
    } catch {
        return false;
    }

    const target = url.searchParams.get('host') || url.hostname;
    if (!target) return false;
    if (CLOUD_SQL_SOCKET.test(target)) return true;
    return operatorTrustedHosts().has(target.toLowerCase());
}

/**
 * The socket names a real instance, but in the shared project it may be another tenant's:
 * the platform service account can log in to all of them. So the instance has to be the one
 * this connector was provisioned with (or its replica / migration target).
 */
function connectorOwnsInstance(connectionString: string, storage: StorageConfig): boolean {
    const socket = parseIamConnectionString(connectionString).searchParams.get('host') || '';
    if (!CLOUD_SQL_SOCKET.test(socket)) return true; // operator-listed host

    const parts = socket.slice('/cloudsql/'.length).split(':');
    const instance = parts[parts.length - 1];
    const gcpProject = parts.slice(0, -2).join(':');
    if (gcpProject !== (config.gcp.projectId || process.env.GCP_PROJECT_ID)) return true;

    // A clone in another project may connect to the instance, although it does not manage it.
    if (storage.metadata?.connectsToResourceName === instance) return true;

    const only = { storageConfigs: [storage] } as unknown as Project;
    if (resolveOwnedResourceNames(only, 'cloud-sql').has(instance)) return true;
    // AlloyDB records the cluster; its connection string names the primary instance.
    return [...resolveOwnedResourceNames(only, 'alloydb')].some((cluster) => instance === `${cluster}-primary`);
}

/** Call before attaching an access token to a database connection. */
export function assertTrustedIamTarget(connectionString: string, storage: StorageConfig): void {
    if (!isTrustedIamTarget(connectionString)) {
        throw new UntrustedIamTargetError();
    }
    if (!connectorOwnsInstance(connectionString, storage)) {
        throw new UntrustedIamTargetError(
            'This connection string points at a Cloud SQL instance that does not belong to this connector.'
        );
    }
}

/**
 * Call before a tenant's own command (migration, rollback, seed) is run against this
 * connection in a build. The build starts the Cloud SQL proxy, and may take a backup, with
 * the platform's account, so in those cases the instance has to belong to the connector.
 */
export function assertBuildMayConnect(connectionString: string, storage: StorageConfig, takesBackup = false): void {
    const usesPlatformLogin = connectionString.includes('enable_iam_auth=true');
    if (usesPlatformLogin || (takesBackup && connectionString.includes('/cloudsql/'))) {
        assertTrustedIamTarget(connectionString, storage);
    }
}

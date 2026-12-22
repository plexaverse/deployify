import { looksEncrypted } from '@/lib/env-variables';
import type { EnvVariable, Project, StorageConfig, TeamInvite } from '@/types';

/**
 * What may leave the server.
 *
 * A project document also holds things only the server needs: the creator's GitHub token, the
 * encrypted values of secret variables, and connection strings of external replicas. Every
 * response that contains a project, connector or invite goes through here, for every role.
 * These functions return copies; the stored document keeps the full values.
 */

export const SECRET_MASK = '••••••••';

type Replica = Record<string, unknown> & { connectionString?: unknown };

function withoutConnectionString(replica: unknown): unknown {
    if (!replica || typeof replica !== 'object') return replica;
    const { connectionString, ...rest } = replica as Replica;
    return connectionString ? { ...rest, hasConnectionString: true } : rest;
}

export function toPublicReplica<T>(replica: T): T {
    return withoutConnectionString(replica) as T;
}

export function toPublicMetadata(metadata: StorageConfig['metadata']): StorageConfig['metadata'] {
    if (!metadata) return metadata;
    const safe: Record<string, unknown> = { ...metadata };
    delete safe.providerApiKey;
    delete safe.dbPassword;
    for (const key of ['replicas', 'discoveredReplicas']) {
        if (Array.isArray(safe[key])) safe[key] = (safe[key] as unknown[]).map(withoutConnectionString);
    }
    return safe as StorageConfig['metadata'];
}

export function toPublicStorageConfig<T extends StorageConfig | undefined>(storage: T): T {
    if (!storage?.metadata) return storage;
    return { ...storage, metadata: toPublicMetadata(storage.metadata) };
}

export function toPublicEnvVariable(env: EnvVariable): EnvVariable {
    // The mask stays a string: the CLI reads `value` without checking that it is there.
    const hidden = env.isSecret || env.isEncrypted || looksEncrypted(env.value);
    return hidden ? { ...env, value: SECRET_MASK } : env;
}

export function toPublicProject<T extends Partial<Project> | null | undefined>(project: T): T {
    if (!project) return project;
    const safe: Partial<Project> = { ...project };
    delete safe.githubToken;
    if (safe.envVariables) safe.envVariables = safe.envVariables.map(toPublicEnvVariable);
    if (safe.storageConfigs) safe.storageConfigs = safe.storageConfigs.map(toPublicStorageConfig);
    return safe as T;
}

/** The token IS the invitation, so only the person it was emailed to may have it. */
export function toPublicInvite(invite: TeamInvite): Omit<TeamInvite, 'token'> {
    const { token, ...rest } = invite;
    void token;
    return rest;
}

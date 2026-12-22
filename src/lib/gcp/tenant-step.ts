/**
 * Runs a tenant's own command inside a Cloud Build without giving it the build's identity.
 *
 * A Cloud Build step is attached to a Docker network that serves the build account's
 * credentials to anything in the step. That account can deploy and change every tenant's
 * services, so tenant code (a migration command, `npm install` scripts, a seed script) must
 * never BE a step. A container started from inside a step is on Docker's default network
 * instead, and gets no credentials unless `--network=cloudbuild` is passed:
 * https://cloud.google.com/build/docs/build-config-file-schema#network
 * This is the same isolation `docker build` already gives the tenant's build command.
 *
 * The container works on a COPY of /workspace, so it cannot change files that a later,
 * privileged step will use, and it is not given the Docker socket.
 */
export interface TenantCommandOptions {
    /** Shell command exactly as the tenant wrote it. */
    command: string;
    /** Directory to run in: /workspace or a folder below it. */
    workDir: string;
    envKey: string;
    connectionString: string;
    id?: string;
}

export interface BuildStep {
    name: string;
    entrypoint?: string;
    args: string[];
    dir?: string;
    env?: string[];
    id?: string;
}

const CLOUD_SQL_SOCKET = /\/cloudsql\/([a-z0-9.-]+:[a-z0-9-]+:[a-z0-9-]+)/i;
const PROXY_IMAGE = 'gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.11.0';

/** `$` starts a substitution in a Cloud Build config, so a literal one is written `$$`. */
const literal = (script: string) => script.replaceAll('$', '$$$$');

export function tenantCommandStep(options: TenantCommandOptions): BuildStep {
    const { command, workDir, envKey, connectionString, id } = options;

    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(envKey)) {
        throw new Error(`Invalid environment variable name for a database command: ${envKey}`);
    }

    const instance = connectionString.match(CLOUD_SQL_SOCKET)?.[1];
    // Postgres finds the socket through `host=/cloudsql/...`; MySQL needs it named `socket=`.
    const target = instance && /^mysql/i.test(connectionString)
        ? connectionString.replace(/host=[^&?]+/, `socket=/cloudsql/${instance}`)
        : connectionString;

    // The proxy is ours, so it may use the build account. Only its socket is shared.
    const iamLogin = connectionString.includes('enable_iam_auth=true') ? ' --auto-iam-authn' : '';
    const startProxy = instance
        ? [
            'docker volume create dfy-cloudsql >/dev/null',
            'docker run -d --rm --name dfy-sql-proxy --user root --network cloudbuild -v dfy-cloudsql:/cloudsql ' +
                `${PROXY_IMAGE}${iamLogin} --unix-socket /cloudsql ${instance} >/dev/null`,
            "trap 'docker rm -f dfy-sql-proxy >/dev/null 2>&1; docker volume rm dfy-cloudsql >/dev/null 2>&1' EXIT",
            'sleep 5',
        ]
        : [];

    const script = [
        'set -e',
        ...startProxy,
        // Values are taken from this step's environment by name, never placed in the script.
        `box=$(docker create ${instance ? '-v dfy-cloudsql:/cloudsql ' : ''}-e DFY_COMMAND -e DFY_DIR -e "${envKey}=$DFY_DATABASE" ` +
            `node:20 sh -c 'cd "$DFY_DIR" && npm install && sh -c "$DFY_COMMAND"')`,
        'docker cp /workspace/. "$box":/workspace',
        'docker start -a "$box"',
        'docker rm "$box" >/dev/null',
    ].join('\n');

    return {
        name: 'gcr.io/cloud-builders/docker',
        entrypoint: 'bash',
        args: ['-c', literal(script)],
        env: [`DFY_COMMAND=${command}`, `DFY_DIR=${workDir}`, `DFY_DATABASE=${target}`],
        ...(id ? { id } : {}),
    };
}

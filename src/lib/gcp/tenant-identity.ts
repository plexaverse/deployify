import { createHash } from 'node:crypto';
import { config } from '@/lib/config';
import { getGcpAccessToken, getGcpProjectNumber } from '@/lib/gcp/auth';
import { gcpPath } from '@/lib/gcp/path';
import { grantSecretAccess } from '@/lib/gcp/secrets';

/**
 * The Google accounts that tenant apps and builds run as.
 *
 * Without these settings everything runs as the project's default compute account, which can do
 * far more than an app needs. Code inside a container can always ask for its own account's
 * token, so an app should have an account of its own that can do nothing but read its secrets.
 *
 *   TENANT_IDENTITY_MODE=per-project   each project's apps get their own account
 *   TENANT_IDENTITY_PROJECTS=id1,id2   only these project ids ('*' or unset: all), to move
 *                                      existing projects over one at a time
 *   GCP_BUILD_SERVICE_ACCOUNT=<email>  the account builds run as
 *
 * scripts/setup-identities.sh creates the accounts these settings need.
 */
const IAM_API = 'https://iam.googleapis.com/v1';

const platformProject = () => config.gcp.projectId || process.env.GCP_PROJECT_ID || '';

export function buildServiceAccount(): string | undefined {
    return (process.env.GCP_BUILD_SERVICE_ACCOUNT || '').trim() || undefined;
}

export function usesOwnIdentity(projectId: string): boolean {
    if ((process.env.TENANT_IDENTITY_MODE || '').trim().toLowerCase() !== 'per-project') return false;
    const listed = (process.env.TENANT_IDENTITY_PROJECTS || '*').split(',').map((s) => s.trim()).filter(Boolean);
    return listed.includes('*') || listed.includes(projectId);
}

/** Google allows 6 to 30 characters. */
export function runtimeAccountId(projectId: string): string {
    return `dfy-rt-${createHash('sha256').update(projectId).digest('hex').slice(0, 20)}`;
}

function runtimeAccountEmail(projectId: string): string {
    return `${runtimeAccountId(projectId)}@${platformProject()}.iam.gserviceaccount.com`;
}

function accountPath(email: string): string {
    if (!/^[a-z0-9-]+@[a-z0-9.-]+\.gserviceaccount\.com$/.test(email)) {
        throw new Error('Not a Google service account address');
    }
    return `${gcpPath`projects/${platformProject()}`}/serviceAccounts/${email}`;
}

/** Adds the account builds run as to a build. Such a build has to say where its logs go. */
export function withBuildAccount<T extends object>(build: T): T {
    const account = buildServiceAccount();
    if (!account) return build;
    const options = (build as { options?: object }).options;
    return {
        ...build,
        serviceAccount: accountPath(account),
        options: { ...options, logging: 'CLOUD_LOGGING_ONLY' },
    };
}

async function iam(path: string, body: object): Promise<Response> {
    return fetch(`${IAM_API}/${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${await getGcpAccessToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
}

/** A new account is not known everywhere at once, so the first grants to it can fail. */
async function retry(what: string, attempt: () => Promise<boolean>, waitMs: number): Promise<void> {
    for (let i = 0; i < 6; i++) {
        if (await attempt()) return;
        await new Promise((done) => setTimeout(done, waitMs));
    }
    throw new Error(`Could not ${what}. The deployment was stopped.`);
}

async function ensureAccount(projectId: string, waitMs: number): Promise<string> {
    const email = runtimeAccountEmail(projectId);
    const created = await iam(`${gcpPath`projects/${platformProject()}`}/serviceAccounts`, {
        accountId: runtimeAccountId(projectId),
        serviceAccount: { displayName: `Deployify app ${projectId}`.slice(0, 100) },
    });
    if (!created.ok && created.status !== 409) {
        throw new Error(`Could not create the account this app runs as (${created.status}). The deployment was stopped.`);
    }

    // The build deploys the app, and may only do that for accounts it is allowed to use.
    const builder = buildServiceAccount();
    if (builder) {
        const account = accountPath(email);
        const member = `serviceAccount:${builder}`;
        await retry('let the build use the account of this app', async () => {
            const current = await iam(`${account}:getIamPolicy`, {});
            if (!current.ok) return false;
            const policy = await current.json() as { bindings?: { role: string; members: string[] }[] };
            const role = 'roles/iam.serviceAccountUser';
            const bindings = policy.bindings || [];
            if (bindings.some((b) => b.role === role && b.members.includes(member))) return true;
            const updated = await iam(`${account}:setIamPolicy`, { policy: { ...policy, bindings: [...bindings, { role, members: [member] }] } });
            return updated.ok;
        }, waitMs);
    }
    return email;
}

/**
 * Prepares the account a deployment will run as and lets it read the deployment's secrets.
 * Returns undefined when nothing is configured: the service then keeps the account it has.
 * Throws instead of quietly using the shared account.
 */
export async function prepareRuntimeIdentity(
    projectId: string,
    needs: { runtimeSecrets?: Record<string, string>; cloudSqlInstances?: string[] },
    waitMs = 2000
): Promise<string | undefined> {
    const own = usesOwnIdentity(projectId);
    if (process.env.MOCK_DB === 'true' || (!own && !buildServiceAccount())) return undefined;

    let account: string;
    // Databases on Cloud SQL know the shared account as their user and as the owner of the
    // tables. Such a project stays on it, named here because a service keeps its last account.
    const keepsShared = !own || (needs.cloudSqlInstances?.length ?? 0) > 0;
    if (keepsShared) {
        const number = config.gcp.projectNumber || await getGcpProjectNumber(platformProject());
        if (!number) throw new Error('Could not find the account this app runs as. The deployment was stopped.');
        account = `${number}-compute@developer.gserviceaccount.com`;
        if (own) console.warn(`[TenantIdentity] ${projectId} uses Cloud SQL and stays on the shared account.`);
    } else {
        account = await ensureAccount(projectId, waitMs);
    }

    for (const secret of new Set(Object.values(needs.runtimeSecrets || {}))) {
        const match = /^projects\/([^/]+)\/secrets\/([^/]+)/.exec(secret);
        const [gcpProject, name] = match ? [match[1], match[2]] : [platformProject(), secret];
        await retry('let the app read its secrets', () => grantSecretAccess(name, account, gcpProject), waitMs);
    }
    return account;
}

/** Removes the project's account. Call it once its services are gone. */
export async function deleteRuntimeIdentity(projectId: string): Promise<void> {
    if (process.env.MOCK_DB === 'true' || !usesOwnIdentity(projectId)) return;
    const response = await fetch(`${IAM_API}/${accountPath(runtimeAccountEmail(projectId))}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${await getGcpAccessToken()}` },
    });
    if (!response.ok && response.status !== 404) {
        console.error(`[TenantIdentity] Could not delete the account of ${projectId}: ${response.status}`);
    }
}

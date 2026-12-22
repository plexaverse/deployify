import { config } from '@/lib/config';
import { getGcpAccessToken } from './auth';
import { tenantCommandStep } from './tenant-step';
import { gcpPath } from '@/lib/gcp/path';
import { createMysqlConnection, createPgClient } from '@/lib/db-drivers';
import { withBuildAccount } from '@/lib/gcp/tenant-identity';

const CLOUD_BUILD_API = 'https://cloudbuild.googleapis.com/v1';

/**
 * Trigger a seeding execution using GCP Cloud Build
 */
export async function runSeed(
    projectId: string,
    repoFullName: string,
    commitSha: string,
    connectionString: string,
    envKey: string,
    command: string,
    projectRegion?: string | null,
    rootDirectory?: string | null
): Promise<{ operationName: string }> {
    if (process.env.MOCK_DB === 'true') {
        const id = `seed-${projectId}-${Date.now()}`;
        return { operationName: `projects/mock/locations/global/builds/${id}` };
    }

    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
    const region = projectRegion || config.gcp.region || 'asia-south1';
    const accessToken = await getGcpAccessToken();

    // Get repository name from full name (owner/repo -> repo)
    const repoName = repoFullName.split('/')[1] || repoFullName;

    const workDir = rootDirectory ? `/workspace/${rootDirectory.replace(/^\/+|\/+$/g, '')}` : '/workspace';

    const buildConfig = {
        source: {
            connectedRepository: {
                repository: `${gcpPath`projects/${gcpProjectId}/locations/${region}`}/connections/deployify-github/repositories/${repoName}`,
                revision: commitSha,
            },
        },
        steps: [tenantCommandStep({ command, workDir, envKey, connectionString })],
        tags: ['deployify-seeding', projectId],
    };

    const response = await fetch(
        `${CLOUD_BUILD_API}/${gcpPath`projects/${gcpProjectId}/locations/${region}`}/builds`,
        {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(withBuildAccount(buildConfig)),
        }
    );

    if (!response.ok) {
        throw new Error(`Failed to trigger seeding build: ${await response.text()}`);
    }

    const data = await response.json();
    return { operationName: data.name };
}

/**
 * Perform data anonymization during seeding or cloning (Phase 122 - SQL Masking)
 */
export async function anonymizeData(
    connectionString: string,
    tableConfig: { table: string; columns: string[] }[]
): Promise<void> {
    const isPostgres = connectionString.includes('postgresql');
    const isMysql = connectionString.includes('mysql');

    if (process.env.MOCK_DB === 'true') {
        console.log(`[Anonymizer] MOCK: Anonymizing ${isPostgres ? 'Postgres' : 'MySQL'} data...`);
        return;
    }

    const salt = process.env.ANONYMIZATION_SALT || 'deployify-salt';

    if (isPostgres) {
        const client = await createPgClient({
            connectionString,
            ssl: { rejectUnauthorized: true }
        });
        await client.connect();

        try {
            for (const config of tableConfig) {
                const setClause = config.columns
                    .map(col => `"${col}" = MD5("${col}" || '${salt}')`)
                    .join(', ');
                await client.query(`UPDATE "${config.table}" SET ${setClause}`);
            }
        } finally {
            await client.end();
        }
    } else if (isMysql) {
        const connection = await createMysqlConnection(connectionString);

        try {
            for (const config of tableConfig) {
                const setClause = config.columns
                    .map(col => `\`${col}\` = MD5(CONCAT(\`${col}\`, '${salt}'))`)
                    .join(', ');
                await connection.execute(`UPDATE \`${config.table}\` SET ${setClause}`);
            }
        } finally {
            await connection.end();
        }
    }

    console.log(`[Anonymizer] Data masking completed for ${tableConfig.length} tables.`);
}

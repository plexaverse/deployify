import type { BigQuery } from '@google-cloud/bigquery';
import { SqlRefusedError, splitSql } from './sql-text';

/**
 * BigQuery connectors are queried with the platform's own account, which can see every dataset
 * in the platform's project. The query text therefore has to be held to the connector's dataset.
 */
export interface BigQueryScope {
    projectId: string;
    datasetId: string;
    location: string;
}

interface QueryStatistics {
    totalBytesProcessed?: string;
    query?: {
        statementType?: string;
        referencedTables?: { projectId?: string; datasetId?: string }[];
        referencedRoutines?: { projectId?: string; datasetId?: string }[];
    };
}

const OUTSIDE = 'Forbidden: This query reads something outside this connector\'s dataset';

/** Sources that BigQuery's own list of referenced tables does not mention. */
export function assertNoHiddenSources(query: string, { projectId, datasetId }: BigQueryScope): void {
    for (const { skeleton } of splitSql(query, 'bigquery', true)) {
        if (/`[^`]*\\/.test(skeleton)) throw new SqlRefusedError('Forbidden: Escapes in quoted names are not allowed in Data Lab');

        const names = skeleton.replace(/`/g, '').replace(/\s*\.\s*/g, '.');
        if (/\b(?:EXTERNAL_QUERY|EXTERNAL_OBJECT_TRANSFORM|CONNECTION_ID)\b/i.test(names) || /\b(?:AI|ML)\.\w+\s*\(/i.test(names)) {
            throw new SqlRefusedError(OUTSIDE);
        }
        for (const match of names.matchAll(/INFORMATION_SCHEMA|__TABLES(?:_SUMMARY)?__/gi)) {
            const path = /[\w.:-]*$/.exec(names.slice(0, match.index))?.[0];
            if (path !== `${datasetId}.` && path !== `${projectId}.${datasetId}.`) throw new SqlRefusedError(OUTSIDE);
        }
    }
}

export interface BigQueryEstimate {
    bytesScanned: number;
    estimatedCost: number;
}

/** Asks BigQuery what the query would do, without running it, and refuses anything out of scope. */
export async function checkBigQueryQuery(bq: Pick<BigQuery, 'createQueryJob'>, query: string, scope: BigQueryScope): Promise<BigQueryEstimate> {
    assertNoHiddenSources(query, scope);

    const [job] = await bq.createQueryJob({ ...queryOptions(query, scope), dryRun: true });
    const statistics: QueryStatistics = job.metadata?.statistics || {};

    if (statistics.query?.statementType !== 'SELECT') {
        throw new SqlRefusedError('Forbidden: Only a single SELECT query is allowed in Data Lab');
    }
    const sources = [...(statistics.query.referencedTables || []), ...(statistics.query.referencedRoutines || [])];
    if (sources.some((s) => s.projectId !== scope.projectId || s.datasetId !== scope.datasetId)) {
        throw new SqlRefusedError(OUTSIDE);
    }

    const bytesScanned = parseInt(statistics.totalBytesProcessed || '0', 10) || 0;
    // On-demand pricing: $6.25 per TB.
    return { bytesScanned, estimatedCost: parseFloat(((bytesScanned / 1024 ** 4) * 6.25).toFixed(4)) };
}

export function queryOptions(query: string, { projectId, datasetId, location }: BigQueryScope) {
    return {
        query,
        location,
        useLegacySql: false,
        defaultDataset: { projectId, datasetId },
        // The platform pays for the scan. 100 GB unless configured.
        maximumBytesBilled: process.env.BIGQUERY_MAX_BYTES_BILLED || String(100 * 1024 ** 3),
    };
}

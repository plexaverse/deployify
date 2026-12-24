/**
 * Corrects deployments that were recorded as "Build timed out" although their build went on.
 *
 * The dashboard used to give up on a deployment 30 minutes after it was created, without asking
 * Cloud Build. Longer builds, and builds whose result was first looked at later, were stored as
 * failed even when they went live. This asks Cloud Build how each of them really ended.
 *
 * Only the deployment records change. Nothing is deployed, no message is sent, and usage is not
 * counted again. A record that changed in the meantime is left alone.
 *
 *   npx tsx scripts/repair-timed-out-deployments.ts            # shows what would change
 *   npx tsx scripts/repair-timed-out-deployments.ts --apply    # writes it
 *
 * Needs the Firebase settings in .env.local and a signed-in gcloud.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { FieldValue } from 'firebase-admin/firestore';

for (const line of fs.existsSync('.env.local') ? fs.readFileSync(path.resolve('.env.local'), 'utf8').split('\n') : []) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
}

const APPLY = process.argv.includes('--apply');
const FAILED: Record<string, string> = { FAILURE: 'Build failure', TIMEOUT: 'Build timeout', CANCELLED: 'Build cancelled' };

async function main() {
    const { getDb, Collections } = await import('../src/lib/firebase');
    const { newestRevisionBetween } = await import('../src/lib/gcp/cloudrun');
    const { generateServiceName, getProjectSlugForDeployment } = await import('../src/lib/utils');
    const { config } = await import('../src/lib/config');
    const { gcpPath } = await import('../src/lib/gcp/path');

    const gcp = config.gcp.projectId;
    const token = execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const ask = async (url: string) => {
        const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
        return response.ok ? response.json() : null;
    };

    const db = getDb();
    const [rows, projectRows] = await Promise.all([
        db.collection(Collections.DEPLOYMENTS).where('errorMessage', '==', 'Build timed out').get(),
        db.collection(Collections.PROJECTS).get(),
    ]);
    const projects = new Map(projectRows.docs.map((doc) => [doc.id, doc.data()]));
    const services = new Map<string, Promise<{ uri?: string; revisions: { name?: string; createTime?: string }[] }>>();
    const serviceOf = (region: string, name: string) => {
        const base = `https://run.googleapis.com/v2/${gcpPath`projects/${gcp}/locations/${region}/services/${name}`}`;
        if (!services.has(base)) {
            services.set(base, Promise.all([ask(base), ask(`${base}/revisions?pageSize=100`)])
                .then(([service, list]) => ({ uri: service?.uri, revisions: list?.revisions || [] })));
        }
        return services.get(base)!;
    };

    const count: Record<string, number> = {};
    const add = (what: string) => { count[what] = (count[what] || 0) + 1; };

    const repair = async (doc: (typeof rows.docs)[number]) => {
        const row = doc.data();
        const project = projects.get(row.projectId);
        if (row.status !== 'error' || !row.cloudBuildId || !project) return add('skipped: no build or no project');

        // The project may have moved since; the link to the log names the region of that time.
        const region = String(row.buildLogs?.[0] || '').match(/region=([a-z0-9-]+)/)?.[1] || project.region || config.gcp.region;
        const build = await ask(`https://cloudbuild.googleapis.com/v1/${gcpPath`projects/${gcp}/locations/${region}/builds/${row.cloudBuildId}`}`);
        if (!build) return add('skipped: build not found');

        let changes: Record<string, unknown>;
        if (build.status === 'SUCCESS') {
            const name = generateServiceName(getProjectSlugForDeployment(project as never, row as never));
            const service = await serviceOf(region, name);
            const revision = newestRevisionBetween(service.revisions, build.startTime, build.finishTime);
            changes = {
                status: 'ready',
                errorMessage: FieldValue.delete(),
                readyAt: new Date(build.finishTime),
                buildDurationMs: new Date(build.finishTime).getTime() - new Date(build.startTime).getTime(),
                ...(service.uri ? { url: service.uri } : {}),
                ...(revision ? { cloudRunRevision: revision } : {}),
            };
            add(`really worked${revision ? ', and can be rolled back to' : ''}`);
        } else if (FAILED[build.status]) {
            changes = { status: build.status === 'CANCELLED' ? 'cancelled' : 'error', errorMessage: FAILED[build.status] };
            add(`really ended as ${build.status}`);
        } else {
            return add(`skipped: ${build.status}`);
        }
        if (APPLY) await doc.ref.update({ ...changes, updatedAt: new Date() }, { lastUpdateTime: doc.updateTime });
    };

    for (let i = 0; i < rows.docs.length; i += 10) {
        const results = await Promise.allSettled(rows.docs.slice(i, i + 10).map(repair));
        results.forEach((result) => { if (result.status === 'rejected') { add('not written'); console.error(String(result.reason).slice(0, 200)); } });
    }

    console.log(`${APPLY ? 'WRITTEN' : 'DRY RUN, nothing written'}: ${rows.size} deployments marked "Build timed out"`);
    console.table(count);
}

main().then(() => process.exit(0), (error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });

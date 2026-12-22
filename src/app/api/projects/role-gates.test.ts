import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

/**
 * checkProjectAccess() allows every team member, viewers included, so each mutating handler
 * has to refuse them itself. This fails when a new one forgets to.
 *
 * Exceptions are handlers that only read or test something, or act on the caller's own
 * saved queries and comments. Add to the list deliberately.
 */
const READ_LIKE = new Set([
    '[id]/storage/[storageId]/diagnose POST',
    '[id]/storage/[storageId]/export/pdf POST',
    '[id]/storage/[storageId]/queries POST',
    '[id]/storage/[storageId]/queries/[queryId] PATCH',
    '[id]/storage/[storageId]/queries/[queryId] DELETE',
    '[id]/storage/[storageId]/queries/[queryId]/comments POST',
    '[id]/storage/[storageId]/telemetry POST',
    '[id]/storage/[storageId]/validate POST',
    '[id]/storage/validate POST',
]);

function routes(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return routes(full);
        return entry.name === 'route.ts' ? [full] : [];
    });
}

test('every mutating project route checks the caller role', () => {
    const root = path.join(process.cwd(), 'src/app/api/projects');
    const ungated: string[] = [];
    let seen = 0;

    for (const file of routes(root)) {
        const parts = fs.readFileSync(file, 'utf8').split(/(?=export async function (?:GET|POST|PUT|PATCH|DELETE)\()/);
        for (const part of parts.slice(1)) {
            const method = part.match(/^export async function (\w+)/)![1];
            if (method === 'GET') continue;
            seen++;
            const id = `${path.relative(root, path.dirname(file))} ${method}`;
            if (!/\.role\b|canManageDomains/.test(part) && !READ_LIKE.has(id)) ungated.push(id);
        }
    }

    assert.ok(seen > 40, `only ${seen} handlers found; the scan is not looking in the right place`);
    assert.deepStrictEqual(ungated, []);
});

test('viewers can still list dashboards', () => {
    const file = path.join(process.cwd(), 'src/app/api/projects/[id]/storage/dashboards/route.ts');
    const [, get, post] = fs.readFileSync(file, 'utf8').split(/(?=export async function (?:GET|POST)\()/);
    assert.ok(!get.includes("'viewer'"));
    assert.ok(post.includes("'viewer'"));
});

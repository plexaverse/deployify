import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert';
import { config } from '@/lib/config';
import { assertBucketAllowed, BucketNotAllowedError } from './gcs';

const KEYS = ['MOCK_DB', 'GCP_PROJECT_ID'];
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const realFetch = globalThis.fetch;
const OWN = config.gcp.projectNumber || '42';
let bucket: [number, object];
let list: [number, object];
let asked = 0;

beforeEach(() => {
    delete process.env.MOCK_DB;
    process.env.GCP_PROJECT_ID = config.gcp.projectId || 'plat-project';
    bucket = [200, { projectNumber: '777' }];
    list = [200, {}];
    asked = 0;
    globalThis.fetch = (async (input: string | URL) => {
        const url = String(input);
        const [status, body] = url.includes('metadata.google.internal') ? [200, { access_token: 't' }]
            : url.includes('cloudresourcemanager') ? [200, { projectNumber: OWN }]
                : url.includes('/b?project=') ? list : bucket;
        if (url.includes('storage.googleapis.com')) asked++;
        return new Response(JSON.stringify(body), { status: status as number });
    }) as typeof fetch;
});
afterEach(() => {
    globalThis.fetch = realFetch;
    for (const key of KEYS) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
});

const refused = (uri: unknown) => assert.rejects(assertBucketAllowed(uri, 'p1'), BucketNotAllowedError, String(uri));

describe('storage addresses typed in by users', () => {
    test("the project's own export bucket and buckets of other Google projects work", async () => {
        await assertBucketAllowed('gs://deployify-portability-p1/exports/a.sql', 'p1');
        assert.strictEqual(asked, 0);
        await assertBucketAllowed('gs://customer-bucket/a b/dump.sql', 'p1');
        await assertBucketAllowed('gs://customer-bucket/folder/', 'p1');
    });

    test("another project's exports and the platform's buckets are refused", async () => {
        await refused('gs://deployify-portability-p2/exports/a.sql');
        await refused(`gs://${process.env.GCP_PROJECT_ID}_cloudbuild/source/a.tgz`);
        assert.strictEqual(asked, 0);
        bucket = [200, { projectNumber: OWN }];
        await refused('gs://harmless-name/a.sql');
    });

    test('a bucket whose details are hidden is refused only when it is ours', async () => {
        bucket = [403, {}];
        await assertBucketAllowed('gs://customer-bucket/a.sql', 'p1');
        list = [200, { items: [{ name: 'customer-bucket-2' }] }];
        await assertBucketAllowed('gs://customer-bucket/a.sql', 'p1');
        list = [200, { items: [{ name: 'hidden-own' }] }];
        await refused('gs://hidden-own/a.sql');
    });

    test('when it cannot be checked it is refused', async () => {
        bucket = [500, {}];
        await refused('gs://customer-bucket/a.sql');
        bucket = [403, {}];
        list = [403, {}];
        await refused('gs://customer-bucket/a.sql');
    });

    test('anything that is not a plain address is refused', async () => {
        for (const uri of [undefined, 5, '', 'gs://', 'gs://b', 'gs://bucket/', 'https://x/y', 'gs://a@b/c', 'gs://bucket/../other/x', 'gs://bucket/a*', 'gs://bucket/a\nb', 'GS://bucket/a', 'gs://bucket?x/a']) await refused(uri);
        assert.strictEqual(asked, 0);
    });
});

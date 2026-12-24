import { test } from 'node:test';
import assert from 'node:assert';
import { safeDashboardPath } from './after-login';

test('only a plain dashboard page is remembered over a sign-in', () => {
    for (const path of ['/dashboard', '/dashboard/proj_1', '/dashboard/proj_1/deployments']) {
        assert.strictEqual(safeDashboardPath(path), path);
    }
    for (const path of [null, undefined, '', '/', '/login', '//evil.test', 'https://evil.test/dashboard', '/dashboard/../api', '/dashboard//evil.test', '/dashboard\\evil', '/dashboard?x=1', '/dashboardevil', '/dashboard/a\n', `/dashboard/${'a'.repeat(300)}`]) {
        assert.strictEqual(safeDashboardPath(path), null, String(path));
    }
});

import { test } from 'node:test';
import assert from 'node:assert';
import { newestRevisionBetween } from './cloudrun';

test('a build gets the version made while it ran, not a newer or older one', () => {
    const revisions = [
        { name: 'app-3', createTime: '2026-01-03T10:20:00.123456Z' },
        { name: 'app-2', createTime: '2026-01-02T10:20:00Z' },
        { name: 'app-1', createTime: '2026-01-01T10:20:00Z' },
    ];
    assert.strictEqual(newestRevisionBetween(revisions, '2026-01-02T10:00:00Z', '2026-01-02T10:30:00Z'), 'app-2');
    assert.strictEqual(newestRevisionBetween(revisions, '2026-01-01T00:00:00Z', '2026-01-02T23:00:00Z'), 'app-2');
    assert.strictEqual(newestRevisionBetween(revisions, '2026-01-04T00:00:00Z', '2026-01-04T01:00:00Z'), undefined);
    assert.strictEqual(newestRevisionBetween([], '2026-01-04T00:00:00Z', '2026-01-04T01:00:00Z'), undefined);
});

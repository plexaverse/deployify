import test from 'node:test';
import assert from 'node:assert/strict';
import { ago, commitTitle, deploymentStatus, hostOf, successRate } from './deployment-view';

test('ago uses the largest whole unit', () => {
    const now = Date.parse('2026-01-10T12:00:00Z');
    const before = (seconds: number) => ago(now - seconds * 1000, now);
    assert.equal(before(20), 'just now');
    assert.equal(before(12 * 60), '12 min ago');
    assert.equal(before(3600), '1 hour ago');
    assert.equal(before(3 * 86400), '3 days ago');
    assert.equal(before(21 * 86400), '3 weeks ago');
    assert.equal(before(400 * 86400), '1 year ago');
    assert.equal(ago(null, now), '');
    assert.equal(ago('not a date', now), '');
    assert.equal(ago(now + 5000, now), 'just now');
});

test('successRate ignores deployments that have not finished', () => {
    assert.equal(successRate([{ status: 'building' }, { status: 'cancelled' }]), null);
    assert.deepEqual(
        successRate([{ status: 'ready' }, { status: 'ready' }, { status: 'error' }, { status: 'queued' }]),
        { percent: 67, ready: 2, finished: 3 }
    );
});

test('text helpers cope with missing values', () => {
    assert.equal(commitTitle({ gitCommitMessage: 'Add search\n\nLong body' }), 'Add search');
    assert.equal(commitTitle({ gitCommitMessage: '' }), 'No commit message');
    assert.equal(hostOf('https://shop.example.com/'), 'shop.example.com');
    assert.equal(hostOf(null), '');
    assert.equal(deploymentStatus(undefined).label, 'Not deployed');
});

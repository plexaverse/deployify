import { test, describe } from 'node:test';
import assert from 'node:assert';
import { isEphemeralPrDatabase, redisIndex } from './branch-cleanup';
import { getBranchConnectionString } from './db';

const nameFor = (type: string, base: string, template: string | undefined, pr: number) => {
    const conn = getBranchConnectionString(base, type, { enabled: true, template } as never, { pullRequestNumber: pr, projectId: 'project-a' });
    return type === 'firestore' ? conn.replace('firestore://', '') : new URL(conn).pathname.split('/')[1];
};

describe('isEphemeralPrDatabase', () => {
    test('allows the databases branching really creates for the PR', () => {
        const pg = 'postgresql://u:p@h/app';
        assert.ok(isEphemeralPrDatabase(nameFor('cloud-sql-postgres', pg, undefined, 12), 'app', 12));
        assert.ok(isEphemeralPrDatabase(nameFor('cloud-sql-postgres', pg, '{base}{identifier}', 12), 'app', 12));
        assert.ok(isEphemeralPrDatabase(nameFor('mongodb-atlas', 'mongodb://h/app', undefined, 7), 'app', 7));
        assert.ok(isEphemeralPrDatabase(nameFor('firestore', 'firestore://(default)', undefined, 7), '(default)', 7));
    });

    test('keeps permanent databases when the template has no {identifier}', () => {
        const pg = 'postgresql://u:p@h/app';
        assert.ok(!isEphemeralPrDatabase(nameFor('cloud-sql-postgres', pg, '{base}', 12), 'app', 12));
        assert.ok(!isEphemeralPrDatabase(nameFor('cloud-sql-postgres', pg, 'staging', 12), 'app', 12));
        assert.ok(!isEphemeralPrDatabase(nameFor('firestore', 'firestore://victim-db', '{base}', 12), 'victim-db', 12));
    });

    test("keeps another PR's database", () => {
        assert.ok(!isEphemeralPrDatabase('app_pr123', 'app', 12));
        assert.ok(!isEphemeralPrDatabase('app_pr1', 'app', 12));
        assert.ok(!isEphemeralPrDatabase('', 'app', 12));
    });
});

test('the Redis database number is read the way the client reads it', () => {
    assert.strictEqual(redisIndex('redis://h:6379'), 0);
    assert.strictEqual(redisIndex('redis://h:6379/'), 0);
    assert.strictEqual(redisIndex('redis://:pw@h:6379/4'), 4);
    // PR 3 uses number 4. An app that uses 4 itself must not be emptied when that PR closes.
    const app = 'redis://h:6379/4';
    assert.strictEqual(redisIndex(getBranchConnectionString(app, 'memorystore-redis', { enabled: true } as never, { pullRequestNumber: 3 })), redisIndex(app));
});

import { test, describe } from 'node:test';
import assert from 'node:assert';
import { isEphemeralPrDatabase } from './branch-cleanup';
import { getBranchConnectionString } from './db';

const nameFor = (type: string, base: string, template: string | undefined, pr: number) => {
    const conn = getBranchConnectionString(base, type, { enabled: true, template } as never, { pullRequestNumber: pr });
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

import assert from 'node:assert';
import { test, describe } from 'node:test';
import { getBranchConnectionString } from '@/lib/db';
import { validateDatabaseId } from '@/lib/gcp/firestore-admin';

describe('Firestore Branching Logic', () => {
    test('validateDatabaseId should correctly validate Firestore IDs', () => {
        assert.strictEqual(validateDatabaseId('my-db'), true);
        assert.strictEqual(validateDatabaseId('db123'), true);
        assert.strictEqual(validateDatabaseId('1-db'), false); // Must start with letter
        assert.strictEqual(validateDatabaseId('db'), false);   // Too short (min 4)
        assert.strictEqual(validateDatabaseId('a'.repeat(64)), false); // Too long
    });

    const name = (template: string | undefined, context: { pullRequestNumber?: number; branch?: string }, projectId = 'project-a', base = 'prod-db') => {
        const conn = getBranchConnectionString(`firestore://${base}`, 'firestore', { enabled: true, template }, { ...context, projectId });
        assert.ok(conn.startsWith('firestore://'));
        const id = conn.slice('firestore://'.length);
        assert.ok(validateDatabaseId(id), id);
        return id;
    };

    test('the name follows the template and always carries the project', () => {
        assert.match(name('db-{identifier}', { pullRequestNumber: 123 }), /^db-[0-9a-f]{10}-pr123$/);
        assert.match(name(undefined, { branch: 'feat/login' }), /^db-[0-9a-f]{10}-feat-login$/);
        assert.match(name('{base}-preview-{identifier}', { pullRequestNumber: 5 }), /^prod-db-preview-[0-9a-f]{10}-pr5$/);
        assert.match(name('{identifier}', { branch: '123-feat' }), /^db-[0-9a-f]{10}-123-feat$/);
        assert.match(name('staging', { pullRequestNumber: 5 }), /^staging-[0-9a-f]{10}$/);
    });

    test('two projects never share a preview database, whatever the template says', () => {
        const victim = name('db-{identifier}', { pullRequestNumber: 12 }, 'project-b');
        for (const template of ['db-{identifier}', 'staging', victim, `${victim}{identifier}`, `${victim.replace(/-pr12$/, '')}-{identifier}`]) {
            assert.notStrictEqual(name(template, { pullRequestNumber: 12 }, 'project-a'), victim, template);
        }
    });

    test('a long template or branch name never cuts off the pull request number', () => {
        assert.match(name('a-very-long-prefix-that-goes-on-and-on-and-on-for-more-than-sixty-three-{identifier}', { pullRequestNumber: 4242 }), /-pr4242$/);
        name('x-{identifier}-y', { branch: 'b'.repeat(200) });
    });

    test('refuses to build a name without the project', () => {
        assert.throws(() => getBranchConnectionString('firestore://a', 'firestore', { enabled: true }, { pullRequestNumber: 1 }));
    });
});

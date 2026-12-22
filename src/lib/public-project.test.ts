import { test, describe } from 'node:test';
import assert from 'node:assert';
import { SECRET_MASK, toPublicInvite, toPublicProject, toPublicReplica } from './public-project';
import type { Project, TeamInvite } from '@/types';

const project = {
    id: 'p1',
    name: 'shop',
    githubToken: 'enc:1:2:3',
    envVariables: [
        { id: 'e1', key: 'PUBLIC', value: 'hello', isSecret: false, target: 'both' },
        { id: 'e2', key: 'SECRET', value: 'enc:a:b:c', isSecret: true, isEncrypted: true, target: 'both' },
        { id: 'e3', key: 'DRIFTED', value: 'enc:a:b:c', isSecret: false, target: 'both' },
    ],
    storageConfigs: [{
        id: 's1',
        name: 'db',
        type: 'neon',
        metadata: {
            tier: 'small',
            providerApiKey: 'KEY',
            dbPassword: 'PW',
            replicas: [{ id: 'r1', name: 'external', connectionString: 'postgresql://u:PW@h/d' }, { id: 'r2', name: 'managed' }],
            discoveredReplicas: [{ id: 'r3', connectionString: 'postgresql://u:PW@h/d' }],
        },
    }],
} as unknown as Project;

describe('toPublicProject', () => {
    test('removes every secret and keeps the rest', () => {
        const before = JSON.stringify(project);
        const safe = toPublicProject(project);
        const text = JSON.stringify(safe);

        assert.ok(!('githubToken' in safe));
        assert.ok(!/enc:|PW|KEY"/.test(text), text);
        assert.deepStrictEqual(safe.envVariables!.map((e) => e.value), ['hello', SECRET_MASK, SECRET_MASK]);
        const metadata = safe.storageConfigs![0].metadata as Record<string, unknown>;
        assert.strictEqual(metadata.tier, 'small');
        assert.deepStrictEqual(metadata.replicas, [
            { id: 'r1', name: 'external', hasConnectionString: true },
            { id: 'r2', name: 'managed' },
        ]);
        assert.strictEqual(JSON.stringify(project), before, 'the stored document must not be changed');
    });

    test('accepts a missing project and one without variables or connectors', () => {
        assert.strictEqual(toPublicProject(null), null);
        assert.deepStrictEqual(toPublicProject({ id: 'p2' }), { id: 'p2' });
    });
});

test('invites and replicas are returned without what opens them', () => {
    const invite = { id: 'i1', email: 'a@example.test', role: 'admin', token: 'T' } as TeamInvite;
    assert.deepStrictEqual(toPublicInvite(invite), { id: 'i1', email: 'a@example.test', role: 'admin' });
    assert.deepStrictEqual(toPublicReplica({ id: 'r1', status: 'active' }), { id: 'r1', status: 'active' });
});

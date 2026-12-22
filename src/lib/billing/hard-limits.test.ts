import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert';
import { clampInstanceBounds, getCeilingMode, getInstanceCeilings } from '@/lib/gcp/instance-limits';
import { TIERS } from './tiers';
import {
    CLOUD_SQL_TIER_ALLOWLIST, checkStorageProvisionGate, cloudSqlVcpus, countManagedReplicas, countProvisionedInstances,
    decideHardSize, decideProvisionQuota, getHardLimits,
} from './provision-gate';

const KEYS = ['STORAGE_PROVISION_GATE_MODE', 'STORAGE_HARD_LIMIT_SPANNER_UNITS', 'STORAGE_HARD_LIMIT_INSTANCES', 'COMPUTE_LIMIT_MODE'];
afterEach(() => KEYS.forEach((key) => delete process.env[key]));

describe('hard size limits', () => {
    test('everything the dashboard can send still passes', () => {
        for (const tier of CLOUD_SQL_TIER_ALLOWLIST) assert.strictEqual(decideHardSize('cloud-sql-postgres', { tier }).blocked, false, tier);
        for (const nodes of [1, 2, 3]) assert.strictEqual(decideHardSize('cloud-spanner', { nodes }).blocked, false);
        for (const processingUnits of [100, 500, 1000]) assert.strictEqual(decideHardSize('cloud-spanner', { processingUnits }).blocked, false);
        for (const memorySizeGb of [1, 10]) assert.strictEqual(decideHardSize('memorystore-redis', { memorySizeGb }).blocked, false);
        assert.strictEqual(decideHardSize('cloud-sql-mysql', {}).blocked, false);
        assert.strictEqual(decideHardSize('cloud-spanner', { nodes: undefined, processingUnits: null }).blocked, false);
    });

    test('very large sizes are refused, however they are written', () => {
        assert.strictEqual(decideHardSize('cloud-sql-postgres', { tier: 'db-custom-96-624000' }).blocked, true);
        assert.strictEqual(decideHardSize('cloud-sql-postgres', { tier: 'db-perf-optimized-N-128' }).blocked, true);
        assert.strictEqual(decideHardSize('cloud-sql-postgres', { tier: { a: 1 } }).blocked, true);
        for (const nodes of [100, '100', -1, 1.5, [100], true]) assert.strictEqual(decideHardSize('cloud-spanner', { nodes }).blocked, true, String(nodes));
        assert.strictEqual(decideHardSize('memorystore-redis', { memorySizeGb: 300 }).blocked, true);
    });

    test('an instance keeps the size it already has', () => {
        assert.strictEqual(decideHardSize('cloud-sql-postgres', { tier: 'db-custom-96-624000' }, { tier: 'db-custom-96-624000' }).blocked, false);
        assert.strictEqual(decideHardSize('memorystore-redis', { memorySizeGb: 64 }, { memorySizeGb: 64 }).blocked, false);
    });

    test('a limit can be raised without a deploy', () => {
        process.env.STORAGE_HARD_LIMIT_SPANNER_UNITS = '20000';
        assert.strictEqual(decideHardSize('cloud-spanner', { nodes: 20 }).blocked, false);
        process.env.STORAGE_HARD_LIMIT_SPANNER_UNITS = 'oops';
        assert.strictEqual(getHardLimits().spannerUnits, 3000);
    });

    test('reads the vCPU count from a machine type', () => {
        assert.strictEqual(cloudSqlVcpus('db-custom-4-15360'), 4);
        assert.strictEqual(cloudSqlVcpus('db-n1-standard-16'), 16);
        assert.strictEqual(cloudSqlVcpus('something'), null);
    });

    test('they apply while plan limits are only logged, and not when the gate is off', async () => {
        const huge = { ownerUserId: 'u', storageType: 'cloud-spanner', requestedSize: { nodes: 100 }, createsNewInstance: false };
        assert.strictEqual((await checkStorageProvisionGate(huge)).blocked, true);
        process.env.STORAGE_PROVISION_GATE_MODE = 'off';
        assert.strictEqual((await checkStorageProvisionGate(huge)).blocked, false);
    });
});

test('replicas and old instances left by a region move count as instances', () => {
    const storage = {
        type: 'cloud-sql-postgres',
        metadata: { provisioned: true, supersededResourceName: 'old', replicas: [{ name: 'a' }, { name: 'b', connectionString: 'postgres://x' }] },
    } as never;
    assert.strictEqual(countManagedReplicas(storage), 1);
    assert.strictEqual(countProvisionedInstances([{ storageConfigs: [storage] }]), 3);
    assert.strictEqual(countProvisionedInstances([{ storageConfigs: [{ type: 'bigquery', metadata: { provisioned: true } } as never] }]), 0);
    assert.strictEqual(decideProvisionQuota('enforce', TIERS.free, 10, Math.max(3, getHardLimits().instances)).blocked, true);
});

test('the deploy ceiling applies by default and leaves normal settings alone', () => {
    assert.strictEqual(getCeilingMode(), 'enforce');
    assert.deepStrictEqual(clampInstanceBounds(0, 10, getCeilingMode(), getInstanceCeilings(), 't'), { min: 0, max: 10, clamped: false });
    assert.deepStrictEqual(clampInstanceBounds(1000, 1000, getCeilingMode(), getInstanceCeilings(), 't'), { min: 20, max: 100, clamped: true });
    process.env.COMPUTE_LIMIT_MODE = 'audit';
    assert.strictEqual(getCeilingMode(), 'audit');
    process.env.COMPUTE_LIMIT_MODE = 'off';
    assert.strictEqual(getCeilingMode(), 'off');
});

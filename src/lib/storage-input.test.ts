import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isValidBranchTemplate, validateConnectorInput } from './storage-input';

describe('validateConnectorInput', () => {
    it('accepts what the dashboard sends', () => {
        assert.equal(validateConnectorInput({}), null);
        for (const region of ['', null, 'asia-south1', 'us-east-1', 'aws-us-east-1', 'US', 'nam5']) {
            assert.equal(validateConnectorInput({ region, metadata: { region }, providerProjectId: '', branchingSettings: { template: '' } }), null);
        }
        for (const template of ['{base}_{identifier}', 'db-{identifier}', 'staging', '{base}']) {
            assert.ok(isValidBranchTemplate(template), template);
        }
    });

    it('refuses values that change a Google Cloud path', () => {
        assert.match(validateConnectorInput({ metadata: { region: 'us-central1/instances/victim#' } })!, /Region/);
        assert.match(validateConnectorInput({ providerProjectId: 'platform/instances/mine#' })!, /project ID/);
        assert.match(validateConnectorInput({ branchingSettings: { template: '..\\..\\{identifier}\\..\\victim' } })!, /template/);
        assert.equal(isValidBranchTemplate('{other}'), false);
    });

    it('does not lock an owner out of a connector that already holds an odd value', () => {
        const stored = { metadata: { region: 'old region' }, providerProjectId: 'Old:Project', branchingSettings: { template: 'my db {identifier}' } };
        assert.equal(validateConnectorInput({
            metadata: { region: 'old region' }, providerProjectId: 'Old:Project', branchingSettings: { template: 'my db {identifier}' },
        }, stored), null);
        assert.notEqual(validateConnectorInput({ branchingSettings: { template: 'my new db' } }, stored), null);
    });
});

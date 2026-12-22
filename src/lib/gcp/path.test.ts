import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gcpPath, gcpResourceName, isGcpProjectId, isSafeGcpSegment, UnsafeGcpNameError } from './path';

describe('gcpPath', () => {
    it('leaves real names exactly as they are', () => {
        assert.equal(
            gcpPath`projects/${'my-project-1'}/locations/${'asia-south1'}/instances/${'prod_db-2'}`,
            'projects/my-project-1/locations/asia-south1/instances/prod_db-2'
        );
        for (const name of ['(default)', '-', 'nam5', 'US', 'example.com', 'aws-us-east-1', 'app$db']) {
            assert.ok(isSafeGcpSegment(name), name);
        }
    });

    it('refuses values that would point the call at another resource', () => {
        const attacks = [
            'asia-south1/services/other#',
            'us-central1/instances/victim:export#',
            'us-central1/instances/victim?x=',
            '..\\..\\pr1\\..\\victim',
            '../victim', '..', '.', '%2e%2e', 'a%2fb', 'a b', 'a\nb', '', '$(id)', 'x;id', '"x"',
        ];
        for (const value of attacks) {
            assert.throws(() => gcpPath`projects/p/locations/${value}/services/s`, UnsafeGcpNameError, value);
        }
    });

    it('checks every part of a complete resource name', () => {
        assert.equal(gcpResourceName('projects/p/operations/o-1'), 'projects/p/operations/o-1');
        assert.throws(() => gcpResourceName('projects/p/../q'), UnsafeGcpNameError);
    });

    it('accepts project ids only, not numbers or paths', () => {
        assert.ok(isGcpProjectId('deployify-app-1'));
        for (const value of ['123456789012', 'x/../platform', 'platform/instances/mine#', 'Ab', '', null]) {
            assert.equal(isGcpProjectId(value), false, String(value));
        }
    });
});

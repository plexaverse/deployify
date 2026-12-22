import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert';
import { mayCreateAccount } from './signup';

const account = (name: string, emails: string[] = [], invited: string[] = []) => mayCreateAccount({
    githubUsername: name,
    verifiedEmails: async () => emails,
    hasInvite: async (list) => list.some((email) => invited.includes(email)),
});
afterEach(() => { delete process.env.SIGNUP_MODE; delete process.env.SIGNUP_ALLOWED; });

describe('new accounts', () => {
    test('anyone can sign up unless it is closed', async () => {
        assert.ok(await account('someone'));
        process.env.SIGNUP_MODE = 'typo';
        assert.ok(await account('someone'));
    });

    test('closed keeps strangers out and lets listed and invited people in', async () => {
        process.env.SIGNUP_MODE = 'closed';
        assert.ok(!await account('someone', ['a@other.com']));
        process.env.SIGNUP_ALLOWED = 'Friend, boss@corp.com, @team.com';
        assert.ok(await account('friend'));
        assert.ok(await account('x', ['Boss@corp.com']));
        assert.ok(await account('x', ['new@team.com']));
        assert.ok(await account('x', ['guest@other.com'], ['guest@other.com']));
        for (const email of ['new@evilteam.com', 'new@team.com.evil.com', 'team.com', 'a@corp.com']) assert.ok(!await account('x', [email]), email);
        assert.ok(!await account('', []));
    });
});

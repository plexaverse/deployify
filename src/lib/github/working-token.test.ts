import { beforeEach, describe, mock, test } from 'node:test';
import assert from 'node:assert';
import { join } from 'node:path';

const FILES = [{ name: 'package.json', type: 'file' }];
let answers: Record<string, number | typeof FILES>;
const asked: string[] = [];

// The installed Node types are older than `mock.module`, which the test command turns on.
(mock as unknown as { module: (path: string, options: object) => void }).module(join(process.cwd(), 'src/lib/github.ts'), {
    namedExports: {
        listRepoFolder: async (token: string) => {
            asked.push(token);
            const answer = answers[token];
            if (typeof answer === 'number') throw Object.assign(new Error('refused'), { status: answer });
            return answer;
        },
    },
});

const check = async (...tokens: (string | undefined)[]) =>
    (await import('./validator')).validateWithWorkingToken(tokens, 'owner', 'repo');

describe('deploying with the GitHub token that still works', () => {
    beforeEach(() => { asked.length = 0; });

    test('a dropped session token gives way to the newer one on the project', async () => {
        answers = { old: 401, saved: FILES };
        const { validation, accessToken } = await check('old', 'saved');
        assert.strictEqual(validation.valid, true);
        assert.strictEqual(accessToken, 'saved');
    });

    test('a working session token is the only one asked', async () => {
        answers = { mine: FILES, saved: FILES };
        assert.strictEqual((await check('mine', 'saved')).accessToken, 'mine');
        assert.deepStrictEqual(asked, ['mine']);
    });

    test('no access is an answer, not a reason to borrow another token', async () => {
        for (const status of [403, 404]) {
            asked.length = 0;
            answers = { mine: status, saved: FILES };
            const { validation } = await check('mine', 'saved');
            assert.strictEqual(validation.valid, false);
            assert.ok(!validation.tokenRejected);
            assert.deepStrictEqual(asked, ['mine']);
        }
    });

    test('asks for a new sign-in when every token was dropped, and never calls it empty', async () => {
        answers = { old: 401, saved: 401 };
        for (const tokens of [['old', 'saved'], ['old', 'old'], ['old', undefined], [undefined, undefined]]) {
            const { validation } = await check(...tokens);
            assert.strictEqual(validation.tokenRejected, true);
            assert.match(validation.error || '', /Sign in again/);
        }
    });

    test('only a folder without files is called empty', async () => {
        answers = { mine: [] };
        assert.match((await check('mine')).validation.error || '', /no files/);
        answers = { mine: 500 };
        assert.match((await check('mine')).validation.error || '', /did not answer/);
    });
});

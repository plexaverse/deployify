import { afterEach, test } from 'node:test';
import assert from 'node:assert';
import { mayBuildPullRequest } from './pull-request-trust';

const pr = (source: string | null, author?: string) => ({
    repository: { id: 1, full_name: 'Acme/shop' },
    pull_request: { head: { ref: 'x', sha: 'y', repo: source === null ? null : { full_name: source } }, author_association: author },
}) as never;

afterEach(() => { delete process.env.FORK_PR_PREVIEW_MODE; });

test('a branch of the repository itself is always built', () => {
    assert.ok(mayBuildPullRequest(pr('acme/Shop', 'CONTRIBUTOR')));
    assert.ok(mayBuildPullRequest(pr('Acme/shop')));
});

test('a fork is built only for people with access to the repository', () => {
    for (const author of ['OWNER', 'MEMBER', 'COLLABORATOR']) assert.ok(mayBuildPullRequest(pr('someone/shop', author)), author);
    for (const author of ['CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER', 'MANNEQUIN', 'NONE', undefined]) {
        assert.ok(!mayBuildPullRequest(pr('someone/shop', author)), String(author));
    }
    assert.ok(!mayBuildPullRequest(pr(null, 'NONE')));
});

test('an operator can allow every fork', () => {
    process.env.FORK_PR_PREVIEW_MODE = 'all';
    assert.ok(mayBuildPullRequest(pr('someone/shop', 'NONE')));
});

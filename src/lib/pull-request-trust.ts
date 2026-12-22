import type { GitHubPullRequestEvent } from '@/types';

/** GitHub's words for people the repository's owner has let in. */
const TRUSTED_AUTHORS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/**
 * Whether a pull request may be built automatically.
 *
 * A preview build runs the code of the pull request with the project's preview variables and
 * uses the owner's build minutes. On a public repository anyone can open one from a fork, so
 * a fork is built only for people who already have access to the repository.
 * FORK_PR_PREVIEW_MODE=all builds every fork.
 */
export function mayBuildPullRequest(payload: Pick<GitHubPullRequestEvent, 'pull_request' | 'repository'>): boolean {
    if ((process.env.FORK_PR_PREVIEW_MODE || '').trim().toLowerCase() === 'all') return true;

    const { head, author_association: author } = payload.pull_request;
    // `repo` is null when the fork has been deleted since.
    const source = head.repo?.full_name;
    if (source && source.toLowerCase() === payload.repository.full_name.toLowerCase()) return true;
    return TRUSTED_AUTHORS.has(author || '');
}

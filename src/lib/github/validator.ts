import { listRepoFolder } from '@/lib/github';

export interface ValidationResult {
    valid: boolean;
    error?: string;
    /** GitHub refused the token itself, so a newer sign-in can fix it. */
    tokenRejected?: boolean;
}

interface RepoContent {
    name: string;
    type: string;
}

/**
 * Validates repository contents based on rules.
 * Pure function for easier testing.
 */
export function validateRepoContents(contents: RepoContent[], framework?: string | null): ValidationResult {
    const fileNames = new Set(contents.map(c => c.name));

    // 1. Check if package.json exists
    if (!fileNames.has('package.json')) {
        return { valid: false, error: 'Missing package.json file. Please ensure this is a valid Node.js project.' };
    }

    // 2. Check for conflicting lock files
    const lockFiles = [
        'package-lock.json',
        'yarn.lock',
        'pnpm-lock.yaml',
        'bun.lockb'
    ];

    const presentLockFiles = lockFiles.filter(file => fileNames.has(file));

    if (presentLockFiles.length > 1) {
        return {
            valid: false,
            error: `Conflicting lock files found: ${presentLockFiles.join(', ')}. Please keep only one lock file to ensure consistent dependencies.`
        };
    }

    // 3. Check for Next.js specific config if framework is detected/set as nextjs
    if (framework === 'nextjs') {
        const hasNextConfig =
            fileNames.has('next.config.js') ||
            fileNames.has('next.config.ts') ||
            fileNames.has('next.config.mjs');

        if (!hasNextConfig) {
            return {
                valid: false,
                error: 'Missing next.config.js (or .ts/.mjs) for Next.js project. Please ensure the configuration file exists in the root directory.'
            };
        }
    }

    // 4. Check for Nuxt specific config
    if (framework === 'nuxt') {
        const hasNuxtConfig =
            fileNames.has('nuxt.config.js') ||
            fileNames.has('nuxt.config.ts') ||
            fileNames.has('nuxt.config.mjs');

        if (!hasNuxtConfig) {
            return {
                valid: false,
                error: 'Missing nuxt.config.js (or .ts/.mjs) for Nuxt project. Please ensure the configuration file exists in the root directory.'
            };
        }
    }

    // 5. Check for SvelteKit specific config
    if (framework === 'sveltekit') {
        const hasSvelteConfig =
            fileNames.has('svelte.config.js') ||
            fileNames.has('svelte.config.ts');

        if (!hasSvelteConfig) {
            return {
                valid: false,
                error: 'Missing svelte.config.js (or .ts) for SvelteKit project. Please ensure the configuration file exists in the root directory.'
            };
        }
    }

    return { valid: true };
}

/** What to tell the user when GitHub did not list the folder. */
export function describeGitHubFailure(status: number | undefined, repoFullName: string, folder: string): ValidationResult {
    if (status === 401) {
        return { valid: false, tokenRejected: true, error: 'GitHub no longer accepts your sign-in. Sign in again, then deploy.' };
    }
    if (status === 404) {
        return {
            valid: false,
            error: folder
                ? `GitHub does not show the folder "${folder}" in ${repoFullName}. Check the root folder in the project settings and your access to the repository.`
                : `GitHub does not show ${repoFullName} to your account. Check that it still exists and that you have access.`,
        };
    }
    if (status === 403 || status === 429) {
        return { valid: false, error: `GitHub did not allow reading ${repoFullName}. It may be limiting requests, or your organization may block this app. Try again in a few minutes.` };
    }
    return { valid: false, error: 'GitHub did not answer. Try again in a minute.' };
}

/**
 * Fetches repository contents and validates them.
 */
export async function validateRepository(
    accessToken: string,
    owner: string,
    repo: string,
    framework?: string | null,
    rootDirectory: string = ''
): Promise<ValidationResult> {
    try {
        const contents = await listRepoFolder(accessToken, owner, repo, rootDirectory);

        if (contents.length === 0) {
            return { valid: false, error: `There are no files in ${rootDirectory ? `the folder "${rootDirectory}" of ` : ''}${owner}/${repo}.` };
        }

        return validateRepoContents(contents, framework);
    } catch (error) {
        const status = (error as { status?: number })?.status;
        console.error(`[GitHub] Could not check ${owner}/${repo} before a deploy (status ${status ?? 'unknown'})`);
        return describeGitHubFailure(status, `${owner}/${repo}`, rootDirectory);
    }
}

/**
 * Checks the repository with the first token GitHub still accepts, and says which one that was.
 * Every sign-in gets its own GitHub token, and GitHub can drop an older one while the session
 * that holds it goes on. Only a refused token leads to the next: "no access" stays the answer.
 */
export async function validateWithWorkingToken(
    tokens: (string | null | undefined)[],
    owner: string,
    repo: string,
    framework?: string | null,
    rootDirectory: string = ''
): Promise<{ validation: ValidationResult; accessToken: string }> {
    const candidates = [...new Set(tokens.filter((token): token is string => !!token))];
    let validation: ValidationResult = describeGitHubFailure(401, `${owner}/${repo}`, rootDirectory);
    for (const accessToken of candidates) {
        validation = await validateRepository(accessToken, owner, repo, framework, rootDirectory);
        if (!validation.tokenRejected) return { validation, accessToken };
    }
    return { validation, accessToken: candidates[0] || '' };
}

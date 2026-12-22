/**
 * Who may create an account.
 *
 *   SIGNUP_MODE=open     anyone with a GitHub account (default)
 *   SIGNUP_MODE=closed   only people on SIGNUP_ALLOWED and people invited to a team
 *   SIGNUP_ALLOWED       GitHub names, email addresses or @domains, separated by commas
 *
 * People who already have an account can always sign in.
 */
export function signupIsClosed(): boolean {
    return (process.env.SIGNUP_MODE || '').trim().toLowerCase() === 'closed';
}

export function isOnSignupList(githubUsername: string, verifiedEmails: string[]): boolean {
    const allowed = new Set((process.env.SIGNUP_ALLOWED || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    if (allowed.has(githubUsername.toLowerCase())) return true;
    return verifiedEmails.some((email) => {
        const address = email.toLowerCase();
        return allowed.has(address) || allowed.has(address.slice(address.lastIndexOf('@')));
    });
}

export interface NewAccount {
    githubUsername: string;
    /** Looked up only when needed. Must contain nothing but addresses GitHub has verified. */
    verifiedEmails: () => Promise<string[]>;
    hasInvite: (emails: string[]) => Promise<boolean>;
}

export async function mayCreateAccount(account: NewAccount): Promise<boolean> {
    if (!signupIsClosed()) return true;
    if (isOnSignupList(account.githubUsername, [])) return true;
    const emails = await account.verifiedEmails();
    return isOnSignupList(account.githubUsername, emails) || (emails.length > 0 && await account.hasInvite(emails));
}

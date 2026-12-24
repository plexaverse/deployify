/** Remembers, for the few minutes a GitHub sign-in takes, which page to go back to. */
export const AFTER_LOGIN_COOKIE = 'deployify_after_login';

/**
 * A page of the dashboard, or null. The value comes from the address bar, so anything that is
 * not a plain dashboard path is dropped: it must never send someone to another site.
 */
export function safeDashboardPath(value: string | null | undefined): string | null {
    return value && value.length <= 200 && /^\/dashboard(\/[A-Za-z0-9_-]+)*$/.test(value) ? value : null;
}

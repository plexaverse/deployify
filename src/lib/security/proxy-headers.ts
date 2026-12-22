/**
 * Header hygiene for the public tenant reverse proxy.
 *
 * The proxy serves tenant applications from Deployify's own origin, so the browser
 * attaches Deployify's first-party cookies to those requests. Forwarding them hands
 * the tenant — who controls the code at `project.productionUrl` — a live
 * `deployify_session` JWT, which embeds the user's GitHub access token.
 *
 * Tenant apps legitimately use their own cookies, so we strip only Deployify's own
 * cookie names and leave everything else untouched.
 */

/** Cookies owned by Deployify. Never forward these to a tenant origin. */
export const PLATFORM_COOKIE_NAMES = [
    'deployify_session',
    'oauth_state',
    'deployify_cli_context',
] as const;

/**
 * Remove Deployify's own cookies from a `Cookie` header value.
 * Returns null when nothing is left to send, so the caller can omit the header.
 */
export function stripPlatformCookies(cookieHeader: string | null | undefined): string | null {
    if (!cookieHeader) {
        return null;
    }

    const kept = cookieHeader
        .split(';')
        .map((pair) => pair.trim())
        .filter((pair) => {
            if (!pair) return false;
            const name = pair.split('=')[0].trim().toLowerCase();
            return !PLATFORM_COOKIE_NAMES.some((platform) => platform.toLowerCase() === name);
        });

    return kept.length > 0 ? kept.join('; ') : null;
}

/**
 * Build the outbound header set for a proxied request.
 *
 * `host`/`connection` are hop-by-hop and were already dropped before this change;
 * we additionally sanitize `cookie`. `authorization` is preserved, because tenant
 * apps use it for their own auth and Deployify never authenticates with it.
 */
export function buildProxyRequestHeaders(inbound: Headers): Headers {
    const headers = new Headers();

    inbound.forEach((value, key) => {
        const lower = key.toLowerCase();

        if (lower === 'host' || lower === 'connection') {
            return;
        }

        if (lower === 'cookie') {
            const safe = stripPlatformCookies(value);
            if (safe) {
                headers.set(key, safe);
            }
            return;
        }

        headers.set(key, value);
    });

    return headers;
}

/**
 * Applied to tenant content requested on Deployify's own origin
 * (`<dashboard>/api/v1/proxy/<slug>/...`) instead of through its subdomain.
 *
 * Without it, a tenant's HTML would run with the dashboard's origin and could call every
 * dashboard API as whoever opened the link. Omitting `allow-same-origin` gives the page an
 * opaque origin: it still renders and runs, but cannot act as the signed-in user.
 */
export const TENANT_SANDBOX_CSP = 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads';

function hostnameOf(host: string | null | undefined): string {
    return (host || '').trim().toLowerCase().replace(/:\d+$/, '');
}

/**
 * True when the request reached the proxy through the tenant's own `<slug>.` hostname, which
 * is what the rewrite in src/proxy.ts produces. Anything else is a direct hit on the route.
 */
export function isServedOnTenantOrigin(host: string | null | undefined, slug: string, dashboardHost: string): boolean {
    const hostname = hostnameOf(host);
    const base = hostnameOf(dashboardHost);
    if (!hostname || hostname === base || hostname === `www.${base}`) return false;
    return hostname.startsWith(`${slug.toLowerCase()}.`);
}

/**
 * Make one upstream `Set-Cookie` safe to pass on, or return null to drop it.
 *
 * - Deployify's own cookie names are dropped, so a tenant cannot plant a session.
 * - A `Domain` covering the dashboard is removed. The cookie then stays on the tenant's own
 *   host, where it works as before, instead of reaching the dashboard and other tenants.
 */
export function sanitizeTenantSetCookie(setCookie: string, dashboardHost: string): string | null {
    const [pair, ...attributes] = setCookie.split(';');
    const name = pair.split('=')[0].trim().toLowerCase();
    if (!name || PLATFORM_COOKIE_NAMES.some((platform) => platform.toLowerCase() === name)) {
        return null;
    }

    const base = hostnameOf(dashboardHost);
    const kept = attributes.filter((attribute) => {
        const [key, value = ''] = attribute.split('=');
        if (key.trim().toLowerCase() !== 'domain') return true;
        const domain = value.trim().toLowerCase().replace(/^\./, '');
        return domain !== base && !base.endsWith(`.${domain}`);
    });

    return [pair, ...kept].join(';');
}

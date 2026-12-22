import { NextRequest, NextResponse } from 'next/server';
import { getProjectBySlugGlobal } from '@/lib/db';
import { getDb, Collections } from '@/lib/firebase';
import { FieldValue } from 'firebase-admin/firestore';
import { trackError } from '@/lib/logging/tracker';
import {
    buildProxyRequestHeaders,
    isTenantRequest,
    MAX_PROXY_HOPS,
    ORIGIN_WIDE_RESPONSE_HEADERS,
    PROXY_HOP_HEADER,
    proxyHop,
    sanitizeTenantSetCookie,
    TENANT_SANDBOX_CSP,
} from '@/lib/security/proxy-headers';
import { BodyTooLargeError, readBody, readUpTo } from '@/lib/security/proxy-body';
import { config } from '@/lib/config';
import { fetchWithSsrfGuard, getProxySsrfMode, ProxyTargetBlockedError } from '@/lib/security/ssrf';

// Every tenant site and the dashboard share this server's memory.
const MAX_REQUEST_BYTES = 32 * 1024 * 1024; // what Cloud Run accepts as well
const MAX_HTML_BYTES = 10 * 1024 * 1024; // larger pages are passed on without the analytics script

// Helper for bot detection
const isBot = (ua: string) => {
    const bots = ['bot', 'crawler', 'spider', 'lighthouse', 'chrome-lighthouse', 'headless'];
    return bots.some(bot => ua.toLowerCase().includes(bot));
};

async function logEdgeEvent(projectId: string, req: NextRequest, path: string) {
    const ua = req.headers.get('user-agent') || '';
    if (isBot(ua)) return;

    let ip = req.headers.get('x-forwarded-for')?.split(',')[0] ||
        req.headers.get('x-real-ip') ||
        'unknown';

    // Privacy: Mask IP
    if (ip !== 'unknown' && ip.includes('.')) {
        const parts = ip.split('.');
        parts[parts.length - 1] = '0';
        ip = parts.join('.');
    } else if (ip !== 'unknown' && ip.includes(':')) {
        const parts = ip.split(':');
        parts[parts.length - 1] = '0000';
        ip = parts.join(':');
    }

    const eventData = {
        projectId,
        type: 'pageview',
        path: path.split('?')[0] || '/',
        referrer: req.headers.get('referer') || '',
        ip,
        userAgent: ua,
        source: 'edge', // Distinguish from client SDK
        timestamp: FieldValue.serverTimestamp(),
    };

    try {
        const db = getDb();
        await db.collection(Collections.ANALYTICS_EVENTS).add(eventData);

        // BigQuery DUAL-WRITE
        const { streamEventToBigQuery } = await import('@/lib/gcp/bigquery');
        streamEventToBigQuery({
            ...eventData,
            source: 'edge',
            timestamp: new Date().toISOString(),
        }).catch(err => console.error('[BigQuery Dual-Write Error (Edge)]:', err));

    } catch (e) {
        console.error('[Edge Analytics] Failed to log event:', e);
    }
}

// Helper to resolve project by slug with fallback logic
async function resolveProject(slug: string) {
    let project = await getProjectBySlugGlobal(slug);

    // Fallback: If slug is like "my-app-853384839522", try "my-app"
    if (!project && slug.includes('-')) {
        const parts = slug.split('-');
        const potentialNumber = parts[parts.length - 1];
        if (/^\d{10,}$/.test(potentialNumber)) {
            const strippedSlug = parts.slice(0, -1).join('-');
            project = await getProjectBySlugGlobal(strippedSlug);
        }
    }

    return project;
}

async function handleProxyRequest(
    req: NextRequest,
    { params }: { params: Promise<{ slug: string; path?: string[] }> }
) {
    const awaitedParams = await params;
    const { slug, path } = awaitedParams;

    const pathStr = path ? `/${path.join('/')}` : '/';
    const searchParams = req.nextUrl.searchParams.toString();
    const fullPath = searchParams ? `${pathStr}?${searchParams}` : pathStr;

    const hop = proxyHop(req.headers);
    if (hop > MAX_PROXY_HOPS) {
        return NextResponse.json({ error: 'This app redirects to itself in a loop.' }, { status: 508 });
    }

    // 1. Resolve Project
    const project = await resolveProject(slug);

    if (!project || !project.productionUrl) {
        console.error(`[Proxy] Project not found or not deployed: ${slug}`);
        return NextResponse.json({
            error: 'Project not found or not deployed',
            slug,
            details: 'If you just deployed, wait 30-60 seconds for Cloud Run to propagate.'
        }, { status: 404 });
    }

    // 2. Fetch from Target
    const baseUrl = project.productionUrl.endsWith('/')
        ? project.productionUrl.slice(0, -1)
        : project.productionUrl;
    const targetUrl = `${baseUrl}${fullPath}`;

    // Security/Safety: Avoid fetching localhost/127.0.0.1 from a production server
    const isProduction = process.env.NODE_ENV === 'production';
    const isLocalTarget = targetUrl.includes('localhost') || targetUrl.includes('127.0.0.1');

    if (isProduction && isLocalTarget) {
        console.error(`[Proxy Security] Blocking localhost target in production: ${targetUrl}`);
        return NextResponse.json({
            error: 'Invalid Target URL',
            message: 'A production server cannot proxy to a local address. Please update the project\'s Production URL in the dashboard.',
            targetUrl
        }, { status: 400 });
    }

    const ssrfMode = getProxySsrfMode();

    try {
        const method = req.method;
        // SECURITY: this proxy serves tenant-controlled origins from Deployify's own
        // domain, so the browser attaches Deployify's first-party cookies. Forwarding
        // them would hand the tenant a live `deployify_session` JWT (which embeds the
        // user's GitHub access token). buildProxyRequestHeaders drops hop-by-hop headers
        // and strips Deployify's own cookies while leaving the tenant's cookies intact.
        const headers = buildProxyRequestHeaders(req.headers);

        // Ensure proper forwarded headers
        headers.set(PROXY_HOP_HEADER, String(hop));
        headers.set('X-Forwarded-Host', req.headers.get('host') || '');
        headers.set('X-Forwarded-Proto', req.headers.get('x-forwarded-proto') || 'https');

        const fetchOptions: RequestInit = {
            method,
            headers,
            cache: 'no-store',
        };

        // Add body for non-GET/HEAD methods
        if (method !== 'GET' && method !== 'HEAD') {
            fetchOptions.body = await readBody(req.body, MAX_REQUEST_BYTES);
        }

        // Mock mode specific handling
        if (process.env.MOCK_DB === 'true' && (project.id === 'mock-id-1' || project.id === 'mock-id-2' || slug === 'audit-id')) {
            const html = `<!DOCTYPE html><html><head><title>Mock Project</title></head><body><h1>Deployed via Deployify (Mock)</h1><p>Path: ${fullPath}</p></body></html>`;
            const mockHeaders = new Headers();
            mockHeaders.set('Content-Type', 'text/html');
            mockHeaders.set('Cache-Control', 'no-cache, no-store, must-revalidate');

            let htmlWithScript = html;
            if (project.analyticsApiKey) {
                const scriptTag = `\n<script src="/deployify-insights.js" data-api-key="${project.analyticsApiKey}" defer></script>\n`;
                htmlWithScript = html.replace('</body>', `${scriptTag}</body>`);
            }

            return new NextResponse(htmlWithScript, {
                status: 200,
                headers: mockHeaders,
            });
        }

        const targetResponse = await fetchWithSsrfGuard(targetUrl, fetchOptions, ssrfMode, hop === 1 ? undefined : 2);

        const contentType = targetResponse.headers.get('content-type') || '';
        const responseHeaders = new Headers();

        // Copy allowed headers from target response
        const skipHeaders = ['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'x-frame-options'];
        targetResponse.headers.forEach((value, key) => {
            const lower = key.toLowerCase();
            if (!skipHeaders.includes(lower) && lower !== 'set-cookie') {
                responseHeaders.set(key, value);
            }
        });

        const dashboardHost = new URL(config.appUrl).host;
        // When Next treats the rewrite as external (it does for HOSTNAME=127.0.0.1) the request
        // arrives a second time with the server's own Host, and the original one is in
        // X-Forwarded-Host. Missing that would sandbox every tenant site.
        const onTenantAddress = isTenantRequest(req.headers, slug, dashboardHost);
        if (onTenantAddress) {
            // Each cookie is its own header; `set` in the loop above kept only the last one,
            // which broke tenant logins that set several.
            for (const cookie of targetResponse.headers.getSetCookie()) {
                const safe = sanitizeTenantSetCookie(cookie, dashboardHost);
                if (safe) responseHeaders.append('Set-Cookie', safe);
            }
        } else {
            // Tenant content on the dashboard's own origin: no cookies, no same-origin access.
            ORIGIN_WIDE_RESPONSE_HEADERS.forEach((name) => responseHeaders.delete(name));
            // A stored copy could be shown later without the sandbox.
            responseHeaders.set('Cache-Control', 'no-store');
            responseHeaders.append('Content-Security-Policy', TENANT_SANDBOX_CSP);
        }

        // 3. Inject SDK and Log Edge Event if HTML (only for GET)
        if (method === 'GET' && contentType.includes('text/html')) {
            // Log analytics at the edge (server-side)
            logEdgeEvent(project.id, req, pathStr).catch(() => { });

            const page = await readUpTo(targetResponse.body, MAX_HTML_BYTES);
            if (page.rest) {
                return new NextResponse(page.rest, { status: targetResponse.status, headers: responseHeaders });
            }
            let html = new TextDecoder().decode(page.bytes);

            if (project.analyticsApiKey) {
                const scriptTag = `\n<script src="/deployify-insights.js" data-api-key="${project.analyticsApiKey}" defer></script>\n`;

                if (html.includes('</body>')) {
                    html = html.replace('</body>', `${scriptTag}</body>`);
                } else if (html.includes('</html>')) {
                    html = html.replace('</html>', `${scriptTag}</html>`);
                } else {
                    html += scriptTag;
                }
            }

            // Ensure content type and prevent undesirable caching for HTML
            responseHeaders.set('Content-Type', 'text/html');
            responseHeaders.set('Cache-Control', 'no-cache, no-store, must-revalidate');

            return new NextResponse(html, {
                status: targetResponse.status,
                headers: responseHeaders,
            });
        }

        // 4. Pass everything else on as it arrives. These statuses may not have a body at all.
        const bodyless = method === 'HEAD' || [204, 205, 304].includes(targetResponse.status);
        if (bodyless) await targetResponse.body?.cancel().catch(() => { });
        return new NextResponse(bodyless ? null : targetResponse.body, {
            status: targetResponse.status,
            headers: responseHeaders,
        });

    } catch (error: unknown) {
        // SSRF guard rejections are an expected/attack condition, not an incident:
        // reuse the existing 502 body shape but skip trackError so an attacker cannot
        // drive unbounded Firestore writes through this un-rate-limited route.
        if (error instanceof ProxyTargetBlockedError) {
            console.error(`[Proxy Security] Blocked proxy target for ${slug}: ${error.message}`);
            return NextResponse.json({
                error: 'Internal Proxy Error',
                message: 'Upstream redirected to a disallowed address.',
                targetUrl
            }, { status: 502 });
        }

        if (error instanceof BodyTooLargeError) {
            return NextResponse.json({ error: 'Request body is too large' }, { status: 413 });
        }

        const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred during proxying';

        // Log to central error tracker
        await trackError({
            message: `Internal Proxy Error: ${errorMessage}`,
            projectId: project?.id,
            error,
            path: fullPath,
            method: req.method,
            metadata: {
                slug,
                targetUrl
            }
        });

        console.error(`Internal Proxy Error (${req.method}):`, error);
        return NextResponse.json({
            error: 'Internal Proxy Error',
            message: errorMessage,
            targetUrl
        }, { status: 502 });
    }
}

export {
    handleProxyRequest as GET,
    handleProxyRequest as POST,
    handleProxyRequest as PUT,
    handleProxyRequest as DELETE,
    handleProxyRequest as PATCH,
    handleProxyRequest as HEAD,
    handleProxyRequest as OPTIONS
};

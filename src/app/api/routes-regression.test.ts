import { test, mock } from 'node:test';
import assert from 'node:assert';
import { NextRequest } from 'next/server';

/** Runs the real handlers; only the database and outbound calls are replaced. */
test('route regressions', async (t) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mockModule = (name: string, namedExports: Record<string, unknown>) => (mock as any).module(name, { namedExports });
    const env = process.env as Record<string, string | undefined>;
    delete env.MOCK_DB;

    const realDb = await import('@/lib/db');
    const realSsrf = await import('@/lib/security/ssrf');
    const realPayments = await import('@/lib/billing/payments');
    const realOrders = await import('@/lib/billing/order-registry');

    const blocked: string[] = [];
    const granted: string[] = [];
    let threatIp = '';
    let lookup: { intent: unknown; retryable: boolean } = { intent: null, retryable: false };

    mockModule('@/lib/auth', { getSession: async () => ({ user: { id: 'u1' }, accessToken: 't' }) });
    mockModule('@/lib/audit', { logAuditEvent: async () => {} });
    mockModule('@/lib/gcp/armor', { blockIp: async (_policy: string, ip: string) => { blocked.push(ip); } });
    mockModule('@/lib/logging/tracker', { trackError: async () => {} });
    mockModule('@/lib/db', {
        ...realDb,
        updateProject: async () => {},
        updateUser: async (id: string) => { granted.push(id); },
        getProjectBySlugGlobal: async (slug: string) => ({ id: 'p1', slug, productionUrl: 'https://tenant.example' }),
    });
    mockModule('@/middleware/rbac', {
        checkProjectAccess: async () => ({
            allowed: true, role: 'member',
            project: {
                id: 'p1', teamId: null, storageConfigs: [{
                    id: 's1', type: 'cloud-sql-postgres', name: 'DB',
                    metadata: { securityReport: { activeThreats: [{ id: 't1', sourceIp: threatIp, status: 'ACTIVE' }] } },
                }],
            },
        }),
    });
    mockModule('@/lib/security/ssrf', {
        ...realSsrf,
        fetchWithSsrfGuard: async () => {
            const headers = new Headers({ 'content-type': 'text/plain' });
            headers.append('set-cookie', 'sid=1; Path=/');
            headers.append('set-cookie', 'csrf=2; Path=/');
            return new Response('ok', { headers });
        },
    });
    mockModule('@/lib/billing/payments', { ...realPayments, verifyWebhookSignature: () => true });
    mockModule('@/lib/billing/order-registry', {
        ...realOrders,
        getVerifyTierMode: () => 'enforce',
        lookupOrderIntent: async () => lookup,
        isPaymentFulfilled: async () => false,
        claimOrderPayment: async () => 'claimed',
        markOrderFulfilled: async () => {},
    });

    const remediate = await import('./projects/[id]/storage/[storageId]/security/remediate/route');
    const block = (ip: string) => {
        threatIp = ip;
        const body = JSON.stringify({ threatId: 't1', action: 'BLOCK_IP' });
        return remediate.POST(new NextRequest('http://localhost/x', { method: 'POST', body }), {
            params: Promise.resolve({ id: 'p1', storageId: 's1' }),
        });
    };

    await t.test('BLOCK_IP takes one public address and nothing wider', async () => {
        for (const ip of ['0.0.0.0/0', '*', 'UNKNOWN', '', '10.0.0.4', '127.0.0.1']) {
            assert.strictEqual((await block(ip)).status, 400, ip);
        }
        assert.deepStrictEqual(blocked, []);
        assert.strictEqual((await block('8.8.4.4')).status, 200);
        assert.deepStrictEqual(blocked, ['8.8.4.4']);
    });

    const proxyRoute = await import('./v1/proxy/[slug]/[[...path]]/route');
    const { config } = await import('@/lib/config');
    const dashboard = new URL(config.appUrl).host;
    const visit = (headers: Record<string, string>) =>
        proxyRoute.GET(new NextRequest('http://localhost/api/v1/proxy/shop', { headers }), {
            params: Promise.resolve({ slug: 'shop', path: [] }),
        });

    await t.test('tenant sites keep every cookie and are not sandboxed', async () => {
        const tenantRequests: Record<string, string>[] = [
            { host: `shop.${dashboard}` },
            // Next re-entered itself: its own Host, the visitor's in X-Forwarded-Host.
            { host: 'localhost:8080', 'x-forwarded-host': `shop.${dashboard}` },
        ];
        for (const headers of tenantRequests) {
            const res = await visit(headers);
            assert.deepStrictEqual(res.headers.getSetCookie(), ['sid=1; Path=/', 'csrf=2; Path=/']);
            assert.ok(!(res.headers.get('content-security-policy') || '').includes('sandbox'));
        }
    });

    await t.test('the same content on the dashboard origin is sandboxed and sets no cookies', async () => {
        const res = await visit({ host: dashboard });
        assert.deepStrictEqual(res.headers.getSetCookie(), []);
        assert.match(res.headers.get('content-security-policy') || '', /sandbox/);
        assert.doesNotMatch(res.headers.get('content-security-policy') || '', /allow-same-origin/);
    });

    const billing = await import('./billing/webhook/route');
    const capture = () => billing.POST(new Request('http://localhost/x', {
        method: 'POST',
        headers: { 'x-razorpay-signature': 's' },
        body: JSON.stringify({
            event: 'payment.captured',
            payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 1, status: 'captured', notes: { userId: 'u1', tierId: 'pro' } } } },
        }),
    }));

    await t.test('a paid order we could not look up is retried, an unknown one is not', async () => {
        lookup = { intent: null, retryable: true };
        assert.strictEqual((await capture()).status, 503);
        lookup = { intent: null, retryable: false };
        assert.strictEqual((await capture()).status, 200);
        assert.deepStrictEqual(granted, []);

        lookup = { intent: { orderId: 'order_1', userId: 'u1', tierId: 'pro', amount: 1, currency: 'INR', source: 'registry' }, retryable: false };
        assert.strictEqual((await capture()).status, 200);
        assert.deepStrictEqual(granted, ['u1']);
    });
});

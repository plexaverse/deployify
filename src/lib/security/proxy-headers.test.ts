import { test, describe } from 'node:test';
import assert from 'node:assert';
import {
    stripPlatformCookies,
    buildProxyRequestHeaders,
    isServedOnTenantOrigin,
    isTenantRequest,
    proxyHop,
    PROXY_HOP_HEADER,
    sanitizeTenantSetCookie,
} from './proxy-headers';

describe('stripPlatformCookies', () => {
    test('removes the session cookie', () => {
        assert.strictEqual(stripPlatformCookies('deployify_session=abc.def.ghi'), null);
    });

    test('keeps a tenant app own cookies', () => {
        assert.strictEqual(stripPlatformCookies('sid=1; theme=dark'), 'sid=1; theme=dark');
    });

    test('removes only the platform cookie from a mixed header', () => {
        assert.strictEqual(
            stripPlatformCookies('sid=1; deployify_session=leak; theme=dark'),
            'sid=1; theme=dark'
        );
    });

    test('strips oauth_state and the CLI context cookie', () => {
        assert.strictEqual(stripPlatformCookies('oauth_state=x; deployify_cli_context=y'), null);
    });

    test('is case-insensitive on the cookie name', () => {
        assert.strictEqual(stripPlatformCookies('DEPLOYIFY_SESSION=abc'), null);
    });

    test('handles null and empty input', () => {
        assert.strictEqual(stripPlatformCookies(null), null);
        assert.strictEqual(stripPlatformCookies(''), null);
    });
});

describe('buildProxyRequestHeaders', () => {
    test('omits the Cookie header entirely when only platform cookies were present', () => {
        const inbound = new Headers({ cookie: 'deployify_session=leak', accept: 'text/html' });
        const out = buildProxyRequestHeaders(inbound);
        assert.strictEqual(out.get('cookie'), null);
        assert.strictEqual(out.get('accept'), 'text/html');
    });

    test('forwards a sanitized Cookie header', () => {
        const inbound = new Headers({ cookie: 'deployify_session=leak; sid=keep' });
        assert.strictEqual(buildProxyRequestHeaders(inbound).get('cookie'), 'sid=keep');
    });

    test('still drops hop-by-hop headers', () => {
        const inbound = new Headers({ host: 'evil', 'user-agent': 'ua' });
        const out = buildProxyRequestHeaders(inbound);
        assert.strictEqual(out.get('host'), null);
        assert.strictEqual(out.get('user-agent'), 'ua');
    });

    test('preserves Authorization for tenant apps', () => {
        const inbound = new Headers({ authorization: 'Bearer tenant-token' });
        assert.strictEqual(buildProxyRequestHeaders(inbound).get('authorization'), 'Bearer tenant-token');
    });
});

describe('isServedOnTenantOrigin', () => {
    test('is true only on the tenant own subdomain', () => {
        assert.ok(isServedOnTenantOrigin('shop.deployify.io', 'shop', 'deployify.io'));
        assert.ok(isServedOnTenantOrigin('shop.localhost:3000', 'shop', 'localhost:3000'));
    });

    test('is false on the dashboard, even for a slug that matches its hostname', () => {
        assert.ok(!isServedOnTenantOrigin('deployify.io', 'shop', 'deployify.io'));
        assert.ok(!isServedOnTenantOrigin('www.deployify.io', 'www', 'deployify.io'));
        assert.ok(!isServedOnTenantOrigin('app.deployify.io', 'app', 'app.deployify.io'));
        assert.ok(!isServedOnTenantOrigin('other.deployify.io', 'shop', 'deployify.io'));
        assert.ok(!isServedOnTenantOrigin(null, 'shop', 'deployify.io'));
    });
});

describe('sanitizeTenantSetCookie', () => {
    const clean = (cookie: string) => sanitizeTenantSetCookie(cookie, 'app.deployify.io');

    test('leaves ordinary tenant cookies untouched', () => {
        const cookie = 'sid=abc; Path=/; HttpOnly; Secure; SameSite=Lax; Expires=Wed, 21 Oct 2027 07:28:00 GMT';
        assert.strictEqual(clean(cookie), cookie);
        assert.strictEqual(clean('sid=1; Domain=shop.app.deployify.io'), 'sid=1; Domain=shop.app.deployify.io');
        assert.strictEqual(clean('sid=1; Domain=.customer.com'), 'sid=1; Domain=.customer.com');
    });

    test('keeps cookies off the dashboard and other tenants', () => {
        assert.strictEqual(clean('sid=1; Domain=.app.deployify.io; Path=/'), 'sid=1; Path=/');
        assert.strictEqual(clean('sid=1; domain=deployify.io; Path=/'), 'sid=1; Path=/');
        assert.strictEqual(clean('deployify_session=forged; Path=/'), null);
    });
});

describe('isTenantRequest', () => {
    const at = (headers: Record<string, string>) => isTenantRequest(new Headers(headers), 'evil', 'app.deployify.io');

    test('a tenant subdomain is the tenant own address, also when Next passes the rewrite back', () => {
        assert.ok(at({ host: 'evil.app.deployify.io' }));
        for (const host of ['127.0.0.1:8080', 'localhost:8080', '0.0.0.0:8080', '[::1]:8080']) {
            assert.ok(at({ host, 'x-forwarded-host': 'evil.app.deployify.io' }), host);
        }
    });

    test('a header set by a page does not switch the sandbox off on the dashboard', () => {
        for (const host of ['app.deployify.io', 'www.app.deployify.io', 'APP.deployify.io:443', 'deployify-abc-el.a.run.app']) {
            assert.ok(!at({ host, 'x-forwarded-host': 'evil.x' }), host);
        }
        assert.ok(!at({ 'x-forwarded-host': 'evil.x' }));
    });
});

test('visitors cannot send the headers that unlock the metadata server', () => {
    const sent = buildProxyRequestHeaders(new Headers({ 'Metadata-Flavor': 'Google', 'X-Google-Metadata-Request': 'True', accept: '*/*' }));
    assert.deepStrictEqual([...sent.keys()], ['accept']);
});

test('counts how often a request went through the proxy', () => {
    assert.strictEqual(proxyHop(new Headers()), 1);
    assert.strictEqual(proxyHop(new Headers({ [PROXY_HOP_HEADER]: '3' })), 4);
    for (const odd of ['-5', 'x', '']) assert.strictEqual(proxyHop(new Headers({ [PROXY_HOP_HEADER]: odd })), 1);
});

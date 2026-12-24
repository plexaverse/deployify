import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createGitHubOAuthUrl, generateOAuthState } from '@/lib/auth';
import { config } from '@/lib/config';
import { AFTER_LOGIN_COOKIE, safeDashboardPath } from '@/lib/security/after-login';
import { normalizeCliCallbackPort, normalizeCliState } from '@/lib/security/cli-callback';

export async function GET(request: NextRequest) {
    try {
        const searchParams = request.nextUrl.searchParams;
        const cli = searchParams.get('cli') === 'true';
        // Only ever persist a validated TCP port. Anything else (e.g.
        // `1@evil.com`) is dropped here so it can never reach the callback's
        // loopback redirect.
        const port = normalizeCliCallbackPort(searchParams.get('port'));

        // Generate CSRF state token
        const state = generateOAuthState();

        // Store state in cookie for verification
        const cookieStore = await cookies();
        cookieStore.set('oauth_state', state, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 60 * 10, // 10 minutes
            path: '/',
        });

        const next = safeDashboardPath(searchParams.get('next'));
        if (next) {
            cookieStore.set(AFTER_LOGIN_COOKIE, next, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax',
                maxAge: 60 * 10, // 10 minutes
                path: '/',
            });
        } else {
            cookieStore.delete(AFTER_LOGIN_COOKIE);
        }

        // Store CLI context if present
        if (cli && port) {
            cookieStore.set('deployify_cli_context', JSON.stringify({ cli, port, state: normalizeCliState(searchParams.get('cli_state')) }), {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
                sameSite: 'lax',
                maxAge: 60 * 10, // 10 minutes
                path: '/',
            });
        }

        // Redirect to GitHub OAuth
        const authUrl = createGitHubOAuthUrl(state);

        return NextResponse.redirect(authUrl);
    } catch (error) {
        console.error('GitHub OAuth error:', error);
        return NextResponse.redirect(new URL('/login?error=oauth_failed', config.appUrl));
    }
}

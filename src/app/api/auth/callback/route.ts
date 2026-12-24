import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { exchangeCodeForToken, getGitHubUser, getGitHubUserEmail, listVerifiedEmails } from '@/lib/github';
import { mayCreateAccount, signupIsClosed } from '@/lib/security/signup';
import { createSessionToken } from '@/lib/auth';
import { getUserById, hasPendingInvite, refreshProjectGitTokens, upsertUser } from '@/lib/db';
import { config } from '@/lib/config';
import { logAuditEvent } from '@/lib/audit';
import { buildCliCallbackUrl } from '@/lib/security/cli-callback';
import { AFTER_LOGIN_COOKIE, safeDashboardPath } from '@/lib/security/after-login';

const COOKIE_NAME = 'deployify_session';

export async function GET(request: NextRequest) {
    try {
        const searchParams = request.nextUrl.searchParams;
        const code = searchParams.get('code');
        const state = searchParams.get('state');
        const error = searchParams.get('error');

        // Handle OAuth errors
        if (error) {
            console.error('GitHub OAuth error:', error);
            return NextResponse.redirect(
                new URL(`/login?error=${encodeURIComponent(error)}`, config.appUrl)
            );
        }

        // Validate required params
        if (!code || !state) {
            return NextResponse.redirect(
                new URL('/login?error=missing_params', config.appUrl)
            );
        }

        // Verify CSRF state
        const cookieStore = await cookies();
        const storedState = cookieStore.get('oauth_state')?.value;

        if (!storedState || storedState !== state) {
            return NextResponse.redirect(
                new URL('/login?error=invalid_state', config.appUrl)
            );
        }

        // Exchange code for access token
        const accessToken = await exchangeCodeForToken(code);

        // Get user info from GitHub
        const githubUser = await getGitHubUser(accessToken);

        if (signupIsClosed() && !(await getUserById(githubUser.id.toString()))) {
            const allowed = await mayCreateAccount({
                githubUsername: githubUser.login,
                verifiedEmails: () => listVerifiedEmails(accessToken),
                hasInvite: hasPendingInvite,
            });
            if (!allowed) {
                return NextResponse.redirect(new URL('/login?error=signup_closed', config.appUrl));
            }
        }

        const email = await getGitHubUserEmail(accessToken);

        // Create or update user in database
        const user = await upsertUser({
            githubId: githubUser.id,
            githubUsername: githubUser.login,
            email: email,
            avatarUrl: githubUser.avatar_url,
            name: githubUser.name,
        });

        try {
            await refreshProjectGitTokens(user.id, accessToken);
        } catch (e) {
            // The old token usually still works, so signing in goes on.
            console.error('Could not store the new GitHub token on the projects:', e);
        }

        // Create session token
        const sessionToken = await createSessionToken(user, accessToken);

        await logAuditEvent(
            null,
            user.id,
            'user.login',
            { method: 'github' }
        );

        // Check for CLI context
        const cliContextCookie = cookieStore.get('deployify_cli_context');
        if (cliContextCookie) {
            try {
                const context = JSON.parse(cliContextCookie.value);
                if (context.cli && context.port) {
                    // `context.port` is attacker-controllable (it comes from the
                    // ?port= query string of /api/auth/github). Build the loopback
                    // URL structurally and reject anything that is not a plain TCP
                    // port, so userinfo (`1@evil.com`) cannot relocate the host and
                    // exfiltrate the session token.
                    const redirectUrl = buildCliCallbackUrl(context.port, sessionToken, context.state);

                    if (redirectUrl) {
                        const response = NextResponse.redirect(redirectUrl);

                        // Clear CLI context and state cookies
                        response.cookies.delete('deployify_cli_context');
                        response.cookies.delete('oauth_state');

                        return response;
                    }

                    console.error(
                        'Rejected CLI callback: invalid port in deployify_cli_context cookie'
                    );
                    // Fall through to the standard browser flow below.
                }
            } catch (e) {
                console.error('Failed to parse CLI context cookie:', e);
            }
        }

        // Create redirect response (standard browser flow)
        const next = safeDashboardPath(cookieStore.get(AFTER_LOGIN_COOKIE)?.value);
        const response = NextResponse.redirect(new URL(next || '/dashboard', config.appUrl));
        response.cookies.delete(AFTER_LOGIN_COOKIE);

        // On Cloud Run, NODE_ENV might not be 'production', so check appUrl instead
        const isSecure = config.appUrl.startsWith('https://');

        // Set session cookie on the response
        response.cookies.set(COOKIE_NAME, sessionToken, {
            httpOnly: true,
            secure: isSecure,
            sameSite: 'lax',
            path: '/',
            maxAge: 7 * 24 * 60 * 60, // 7 days
        });

        // Delete the oauth_state cookie
        response.cookies.delete('oauth_state');

        // Drop any CLI context that was not consumed above (unparseable JSON or
        // a rejected port) so a stale/planted value cannot affect a later login.
        if (cliContextCookie) {
            response.cookies.delete('deployify_cli_context');
        }

        return response;
    } catch (error) {
        console.error('GitHub callback error:', error);
        return NextResponse.redirect(
            new URL('/login?error=callback_failed', config.appUrl)
        );
    }
}

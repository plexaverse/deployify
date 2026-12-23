import { getSession } from '@/lib/auth';
import { DashboardSidebar } from '@/components/DashboardSidebar';
import { TeamProvider } from '@/contexts/TeamContext';
import { GlobalShortcuts } from '@/components/GlobalShortcuts';
import { CommandPalette } from '@/components/CommandPalette';
import { PageTransition } from '@/components/PageTransition';

/** Sidebar, shortcuts and search around every signed-in page. */
export async function AppShell({ children }: { children: React.ReactNode }) {
    // The proxy already checked that a cookie exists. If the session itself is invalid, the
    // API calls would fail, so send the person to sign in again.
    const session = await getSession();

    if (!session) {
        return (
            <div className="grid min-h-screen place-items-center">
                <p className="text-[var(--muted-foreground)]">Taking you to sign in...</p>
                <script dangerouslySetInnerHTML={{ __html: `window.location.href = '/login';` }} />
            </div>
        );
    }

    return (
        <TeamProvider>
            <div className="flex min-h-screen flex-col md:flex-row">
                <GlobalShortcuts />
                <CommandPalette />
                <DashboardSidebar session={session} />
                <main id="main-content" className="min-w-0 flex-1 pt-16 md:pt-0">
                    <PageTransition>{children}</PageTransition>
                </main>
            </div>
        </TeamProvider>
    );
}

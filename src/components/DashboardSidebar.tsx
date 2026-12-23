'use client';

import { useEffect, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname, useParams } from 'next/navigation';
import { ArrowLeft, Menu, Search, X } from 'lucide-react';
import type { Session } from '@/types';
import { TeamSwitcher } from '@/components/TeamSwitcher';
import { Brand } from '@/components/kit';
import { cn } from '@/lib/utils';
import { useStore } from '@/store';

interface DashboardSidebarProps {
    session: Session;
}

const noSubscription = () => () => {};
const isMacDevice = () => navigator.userAgent.includes('Mac');

export function DashboardSidebar({ session }: DashboardSidebarProps) {
    const { isSidebarOpen, setSidebarOpen, toggleSidebar, currentProject } = useStore();
    const pathname = usePathname();
    const params = useParams();
    const isMac = useSyncExternalStore(noSubscription, isMacDevice, () => false);

    // [id] is only a project under /dashboard; the shared pages use the same param name.
    const projectId = typeof params?.id === 'string' && pathname.startsWith('/dashboard/') ? params.id : null;

    // Close the menu after moving to another page on a phone.
    useEffect(() => {
        setSidebarOpen(false);
    }, [pathname, setSidebarOpen]);

    const base = `/dashboard/${projectId}`;
    const items = projectId
        ? [
            { name: 'Overview', href: base },
            { name: 'Deployments', href: `${base}/deployments` },
            { name: 'Databases', href: `${base}/storage` },
            { name: 'Analytics', href: `${base}/analytics` },
            { name: 'Logs', href: `${base}/logs` },
            { name: 'Settings', href: `${base}/settings` },
        ]
        : [
            { name: 'Projects', href: '/dashboard' },
            { name: 'Infrastructure', href: '/dashboard/infrastructure' },
            { name: 'Billing', href: '/billing' },
            { name: 'Settings', href: '/dashboard/settings' },
        ];

    const isActive = (href: string) => {
        if (pathname === href) return true;
        if (href === '/dashboard') return pathname.startsWith('/new') || pathname.startsWith('/dashboard/new');
        return href !== base && pathname.startsWith(`${href}/`);
    };

    const openSearch = () => {
        setSidebarOpen(false);
        window.dispatchEvent(new CustomEvent('open-command-palette'));
    };

    return (
        <>
            <div className="fixed inset-x-0 top-0 z-40 flex h-16 items-center justify-between border-b border-[var(--border)] bg-[var(--glass-bg)] px-4 backdrop-blur-xl md:hidden">
                <Link href="/dashboard" aria-label="Deployify, all projects"><Brand /></Link>
                <button
                    type="button"
                    onClick={toggleSidebar}
                    className="grid h-11 w-11 place-items-center rounded-full"
                    aria-label={isSidebarOpen ? 'Close menu' : 'Open menu'}
                    aria-expanded={isSidebarOpen}
                >
                    {isSidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                </button>
            </div>

            {isSidebarOpen && (
                <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm md:hidden" onClick={() => setSidebarOpen(false)} />
            )}

            <aside
                className={cn(
                    'fixed inset-y-0 left-0 z-50 flex w-[272px] flex-col gap-1.5 overflow-y-auto border-r border-[var(--border)] bg-[var(--background)] px-4 py-6 transition-[transform,visibility] duration-300',
                    'md:visible md:sticky md:top-0 md:z-20 md:h-screen md:w-60 md:shrink-0 md:translate-x-0 md:py-7',
                    isSidebarOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'
                )}
            >
                <Link href="/dashboard" className="mb-3 flex min-h-11 items-center px-3" aria-label="Deployify, all projects">
                    <Brand />
                </Link>

                <button
                    type="button"
                    onClick={openSearch}
                    className="mb-3 flex h-11 items-center gap-2.5 rounded-full border border-[var(--border)] bg-[var(--card)] px-4 text-[0.9375rem] text-[var(--muted-foreground)] transition-colors hover:border-[var(--border-hover)]"
                >
                    <Search className="h-4 w-4" aria-hidden="true" />
                    <span className="flex-1 text-left">Search</span>
                    <kbd className="font-mono text-xs text-[var(--muted)]">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
                </button>

                {projectId && (
                    <>
                        <Link href="/dashboard" className="flex min-h-10 items-center gap-2 px-4 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                            All projects
                        </Link>
                        <p className="truncate px-4 pb-3 font-mono text-base" title={currentProject?.id === projectId ? currentProject.name : undefined}>
                            {currentProject?.id === projectId ? currentProject.name : 'Project'}
                        </p>
                    </>
                )}

                <nav aria-label="Main" className="flex flex-col gap-1.5">
                    {items.map((item) => {
                        const active = isActive(item.href);
                        return (
                            <Link
                                key={item.name}
                                href={item.href}
                                aria-current={active ? 'page' : undefined}
                                className={cn(
                                    'flex min-h-[46px] items-center rounded-full px-4 text-[0.9375rem] transition-colors',
                                    active
                                        ? 'nav-active font-bold'
                                        : 'font-semibold text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]'
                                )}
                            >
                                {item.name}
                            </Link>
                        );
                    })}
                </nav>

                <div className="min-h-6 flex-1" />
                <TeamSwitcher session={session} />
            </aside>
        </>
    );
}

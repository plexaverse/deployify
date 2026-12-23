'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTheme } from 'next-themes';
import { Check, ChevronsUpDown, LogOut, Plus } from 'lucide-react';
import { useTeam } from '@/contexts/TeamContext';
import { useStore } from '@/store';
import { CreateTeamModal } from '@/components/CreateTeamModal';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Skeleton } from '@/components/ui/skeleton';
import type { Session } from '@/types';

const PLAN: Record<string, string> = { free: 'Free plan', pro: 'Pro plan', team: 'Team plan', enterprise: 'Enterprise plan' };
const noSubscription = () => () => {};

function Face({ name, src }: { name: string; src?: string | null }) {
    return (
        <Avatar className="h-9 w-9 bg-[#b8b0ff]">
            {src && <AvatarImage src={src} alt="" />}
            <AvatarFallback className="bg-[#b8b0ff] font-display text-base font-extrabold text-[#0b0830]">
                {name.charAt(0).toUpperCase()}
            </AvatarFallback>
        </Avatar>
    );
}

/** The card at the bottom of the sidebar: which team is open, and everything about the account. */
export function TeamSwitcher({ session }: { session: Session }) {
    const { activeTeam, setActiveTeam, teams, isLoading } = useTeam();
    const { isTeamSwitcherOpen, setTeamSwitcherOpen, toggleTeamSwitcher } = useStore();
    const { resolvedTheme, setTheme } = useTheme();
    const mounted = useSyncExternalStore(noSubscription, () => true, () => false);
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!isTeamSwitcherOpen) return;
        const onPointer = (event: MouseEvent) => {
            if (!containerRef.current?.contains(event.target as Node)) setTeamSwitcherOpen(false);
        };
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setTeamSwitcherOpen(false);
        };
        document.addEventListener('mousedown', onPointer);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onPointer);
            document.removeEventListener('keydown', onKey);
        };
    }, [isTeamSwitcherOpen, setTeamSwitcherOpen]);

    if (isLoading) return <Skeleton className="h-[62px] w-full shrink-0" />;

    const personName = session.user.name || session.user.githubUsername;
    const personalPlan = PLAN[session.user.subscription?.tier || 'free'];
    const rows = [
        { id: null, name: 'Personal', src: session.user.avatarUrl, plan: personalPlan, open: () => setActiveTeam(null) },
        ...teams.map((team) => ({
            id: team.id as string | null,
            name: team.name,
            src: team.avatarUrl,
            plan: team.subscription ? PLAN[team.subscription.tier] : 'Team',
            open: () => setActiveTeam(team),
        })),
    ];
    const current = rows.find((row) => row.id === (activeTeam?.id ?? null)) || rows[0];

    return (
        <div className="relative shrink-0" ref={containerRef}>
            {isTeamSwitcherOpen && (
                <div className="absolute inset-x-0 bottom-full z-50 mb-2 max-h-[70vh] overflow-y-auto rounded-3xl border border-[var(--border)] bg-[var(--popover)] p-2 shadow-[var(--shadow-lg)]">
                    {rows.map((row) => (
                        <button
                            key={row.id ?? 'personal'}
                            type="button"
                            onClick={() => {
                                row.open();
                                setTeamSwitcherOpen(false);
                            }}
                            className="flex min-h-11 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left hover:bg-[var(--secondary)]"
                        >
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-[0.9375rem] font-semibold">{row.name}</span>
                                <span className="block truncate text-xs text-[var(--muted-foreground)]">{row.plan}</span>
                            </span>
                            {row.id === current.id && <Check className="h-4 w-4 text-[var(--primary)]" aria-label="Open now" />}
                        </button>
                    ))}
                    <button
                        type="button"
                        onClick={() => {
                            setIsCreateModalOpen(true);
                            setTeamSwitcherOpen(false);
                        }}
                        className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 text-left text-[0.9375rem] font-semibold text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)]"
                    >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        New team
                    </button>

                    <div className="my-2 h-px bg-[var(--border)]" />

                    {mounted && (
                        <SegmentedControl
                            className="w-full"
                            options={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]}
                            value={resolvedTheme === 'light' ? 'light' : 'dark'}
                            onChange={setTheme}
                        />
                    )}
                    <p className="truncate px-3 pb-1 pt-3 text-xs text-[var(--muted-foreground)]">{personName} · @{session.user.githubUsername}</p>
                    <a
                        href="/api/auth/logout"
                        className="flex min-h-11 items-center gap-2 rounded-2xl px-3 text-[0.9375rem] font-semibold text-[var(--muted-foreground)] hover:bg-[var(--error-bg)] hover:text-[var(--error)]"
                    >
                        <LogOut className="h-4 w-4" aria-hidden="true" />
                        Sign out
                    </a>
                </div>
            )}

            <button
                type="button"
                onClick={toggleTeamSwitcher}
                aria-expanded={isTeamSwitcherOpen}
                className="flex w-full items-center gap-3 rounded-3xl border border-[var(--border)] bg-[var(--card)] p-3 text-left transition-colors hover:border-[var(--border-hover)]"
            >
                <Face name={current.id ? current.name : personName} src={current.src} />
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.9375rem] font-bold">{current.name}</span>
                    <span className="block truncate font-mono text-xs text-[var(--muted-foreground)]">{current.plan}</span>
                </span>
                <ChevronsUpDown className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
            </button>

            <CreateTeamModal isOpen={isCreateModalOpen} onClose={() => setIsCreateModalOpen(false)} />
        </div>
    );
}

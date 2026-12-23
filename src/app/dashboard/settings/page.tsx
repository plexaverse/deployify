'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Dot, PageBody, PageHead, Panel, PanelTitle } from '@/components/kit';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { useTeam } from '@/contexts/TeamContext';
import { auditAction, auditSubject } from '@/lib/audit-words';
import { ago, dateTime } from '@/lib/deployment-view';
import { useStore } from '@/store';
import type { TeamRole, User } from '@/types';

const ROLES: Record<TeamRole, { name: string; can: string }> = {
    owner: { name: 'Owner', can: 'Can do everything, including deleting the team.' },
    admin: { name: 'Admin', can: 'Can manage people and every project.' },
    member: { name: 'Member', can: 'Can create projects, deploy and change settings.' },
    viewer: { name: 'Viewer', can: 'Can look, but not change or deploy anything.' },
};
const PICKABLE: TeamRole[] = ['member', 'admin', 'viewer'];

type Question = { title: string; text: string; button: string; run: () => Promise<void> };

export default function SettingsPage() {
    const { activeTeam, isLoading: isTeamLoading, setActiveTeam, fetchTeams } = useTeam();
    const router = useRouter();
    const [user, setUser] = useState<User | null>(null);
    const [question, setQuestion] = useState<Question | null>(null);
    const [busy, setBusy] = useState(false);
    const {
        teamMembers: members, teamInvites: invites, auditLogs: logs, isLoadingSettings: isLoading, settingsError: error,
        inviteEmail, setInviteEmail, inviteRole, setInviteRole, isInvitingMember: isInviting,
        fetchTeamSettingsData, sendTeamInvite, updateMemberRole, removeTeamMember, revokeTeamInvite,
    } = useStore();

    useEffect(() => {
        if (activeTeam) fetchTeamSettingsData(activeTeam.id);
    }, [activeTeam, fetchTeamSettingsData]);

    useEffect(() => {
        fetch('/api/user')
            .then((response) => response.json())
            .then((data) => { if (data.user) setUser(data.user); })
            .catch((err) => console.error('Failed to fetch user:', err));
    }, []);

    useEffect(() => {
        if (error) {
            toast.error(error);
            useStore.getState().setSettingsError(null);
        }
    }, [error]);

    const send = async (url: string, done: string, failed: string, after: () => void | Promise<void>) => {
        const response = await fetch(url, { method: 'DELETE' });
        if (response.ok) {
            toast.success(done);
            await after();
        } else {
            const data = await response.json().catch(() => ({}));
            toast.error(data.error || failed);
        }
    };

    const leaveScreen = async () => {
        setActiveTeam(null);
        await fetchTeams();
        router.push('/dashboard');
    };

    const answer = async () => {
        if (!question) return;
        setBusy(true);
        try {
            await question.run();
        } catch (err) {
            console.error(err);
            toast.error('That did not work. Please try again.');
        } finally {
            setBusy(false);
            setQuestion(null);
        }
    };

    if (isTeamLoading) {
        return (
            <PageBody>
                <div role="status" aria-label="Loading settings" className="grid gap-8">
                    <Skeleton className="h-16 w-72 max-w-full rounded-2xl lg:ml-[240px]" />
                    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                        <Skeleton className="h-96 rounded-3xl" />
                        <Skeleton className="h-96 rounded-3xl" />
                    </div>
                </div>
            </PageBody>
        );
    }

    const myRole = activeTeam?.membership.role;
    const canManage = myRole === 'owner' || myRole === 'admin';
    const displayName = user?.name || user?.githubUsername || '';

    const profile = (
        <Panel>
            <PanelTitle>Your profile</PanelTitle>
            <div className="mt-6 flex items-center gap-4">
                <Avatar className="h-14 w-14">
                    <AvatarImage src={user?.avatarUrl} alt="" />
                    <AvatarFallback className="bg-[#b8b0ff] font-display text-xl font-extrabold text-[#0b0830]">{(displayName || 'D').charAt(0).toUpperCase()}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                    <p className="truncate text-lg font-bold">{displayName || <Skeleton className="h-5 w-32" />}</p>
                    {user?.email && <p className="truncate text-[var(--muted-foreground)]">{user.email}</p>}
                </div>
            </div>
            <p className="mt-5 flex items-center gap-2.5 text-[0.9375rem] text-[var(--muted-foreground)]">
                <Dot tone="live" />
                Connected with GitHub{user?.githubUsername ? ` as ${user.githubUsername}` : ''}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
                <Link href="/billing" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>Plan and billing</Link>
                <a href="/api/auth/github" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>Connect again</a>
            </div>
        </Panel>
    );

    const deleteAccount = (
        <DangerRow
            title="Delete your account"
            text="Removes you, your personal projects and their data. This cannot be undone."
            button="Delete account"
            onClick={() => setQuestion({
                title: 'Delete your account?',
                text: 'Your projects go offline, and the projects, deploys and data are deleted. This cannot be undone.',
                button: 'Delete account',
                run: () => send('/api/user', 'Account deleted', 'Could not delete the account', () => { window.location.href = '/'; }),
            })}
        />
    );

    return (
        <PageBody>
            <PageHead
                label={activeTeam?.name || 'Personal'}
                title="Settings."
                lead={activeTeam ? 'Who is in the team, what they can do, and what happened lately.' : 'Your account. To work with other people, make a team from the menu at the bottom left.'}
            />

            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                <div className="grid min-w-0 gap-5">
                    {activeTeam ? (
                        <>
                            <Panel>
                                <PanelTitle sub={isLoading ? undefined : `${members.length} ${members.length === 1 ? 'person' : 'people'}${invites.length ? `, ${invites.length} invited` : ''}`}>Team members</PanelTitle>
                                {isLoading ? (
                                    <div className="mt-6 grid gap-4" aria-label="Loading the team">
                                        {[1, 2, 3].map((i) => <Skeleton key={i} className="h-12 rounded-2xl" />)}
                                    </div>
                                ) : (
                                    <ul className="mt-6 divide-y divide-[var(--border)]">
                                        {members.map((member) => {
                                            const name = member.user?.name || member.user?.githubUsername || 'Unknown person';
                                            const isMe = member.userId === activeTeam.membership.userId;
                                            const editable = canManage && member.role !== 'owner' && !isMe;
                                            return (
                                                <li key={member.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 first:pt-0 last:pb-0">
                                                    <Avatar className="h-10 w-10">
                                                        <AvatarImage src={member.user?.avatarUrl} alt="" />
                                                        <AvatarFallback>{name.charAt(0).toUpperCase()}</AvatarFallback>
                                                    </Avatar>
                                                    <div className="min-w-0 flex-1 basis-40">
                                                        <p className="truncate font-semibold">{name}{isMe && <span className="font-normal text-[var(--muted-foreground)]"> (you)</span>}</p>
                                                        <p className="truncate text-sm text-[var(--muted-foreground)]">{member.user?.email}</p>
                                                    </div>
                                                    {editable ? (
                                                        <>
                                                            <div className="w-32 shrink-0">
                                                            <NativeSelect
                                                                aria-label={`Role of ${name}`}
                                                                className="h-10"
                                                                value={member.role}
                                                                onChange={(e) => updateMemberRole(activeTeam.id, member.userId, e.target.value as TeamRole)}
                                                            >
                                                                {PICKABLE.map((role) => <option key={role} value={role}>{ROLES[role].name}</option>)}
                                                            </NativeSelect>
                                                            </div>
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                className="text-[var(--muted-foreground)] hover:text-[var(--error)]"
                                                                aria-label={`Remove ${name}`}
                                                                title="Remove"
                                                                onClick={() => setQuestion({
                                                                    title: `Remove ${name}?`,
                                                                    text: `They lose access to every project in ${activeTeam.name} straight away.`,
                                                                    button: 'Remove',
                                                                    run: async () => { await removeTeamMember(activeTeam.id, member.userId); },
                                                                })}
                                                            >
                                                                <Trash2 className="h-4 w-4" />
                                                            </Button>
                                                        </>
                                                    ) : (
                                                        <span className="text-[0.9375rem] text-[var(--muted-foreground)]">{ROLES[member.role]?.name || member.role}</span>
                                                    )}
                                                </li>
                                            );
                                        })}
                                        {invites.map((invite) => (
                                            <li key={invite.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 last:pb-0">
                                                <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-dashed border-[var(--border-hover)] text-[var(--muted-foreground)]">{invite.email.charAt(0).toUpperCase()}</span>
                                                <div className="min-w-0 flex-1 basis-40">
                                                    <p className="truncate font-semibold">{invite.email}</p>
                                                    <p className="text-sm text-[var(--muted-foreground)]">Invited {ago(invite.createdAt)}</p>
                                                </div>
                                                <span className="text-[0.9375rem] text-[var(--muted-foreground)]">{ROLES[invite.role]?.name || invite.role}</span>
                                                {canManage && (
                                                    <Button
                                                        variant="secondary"
                                                        size="sm"
                                                        onClick={() => setQuestion({
                                                            title: 'Cancel this invite?',
                                                            text: `The link sent to ${invite.email} stops working.`,
                                                            button: 'Cancel invite',
                                                            run: async () => { await revokeTeamInvite(activeTeam.id, invite.id); },
                                                        })}
                                                    >
                                                        Cancel invite
                                                    </Button>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </Panel>

                            <Panel>
                                <PanelTitle>Activity</PanelTitle>
                                {logs.length === 0 ? (
                                    <p className="mt-6 text-[var(--muted-foreground)]">{isLoading ? 'Loading...' : 'Nothing has happened yet.'}</p>
                                ) : (
                                    <ul className="mt-6 max-h-[520px] divide-y divide-[var(--border)] overflow-y-auto">
                                        {logs.map((log) => (
                                            <li key={log.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-3 first:pt-0 last:pb-0">
                                                <span className="min-w-0 truncate">
                                                    {auditAction(log.action)}
                                                    {auditSubject(log.details) && <span className="font-mono text-sm text-[var(--muted-foreground)]"> {auditSubject(log.details)}</span>}
                                                </span>
                                                <span className="row-span-2 text-sm text-[var(--muted-foreground)]" title={dateTime(log.createdAt)}>{ago(log.createdAt)}</span>
                                                <span className="truncate text-sm text-[var(--muted-foreground)]">{log.user?.name || log.user?.email || 'Deployify'}</span>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </Panel>
                        </>
                    ) : profile}

                    <Panel tone="danger">
                        <PanelTitle>{activeTeam ? 'Leave or delete' : 'Delete'}</PanelTitle>
                        <div className="mt-6 divide-y divide-[var(--border)]">
                            {activeTeam && (
                                <DangerRow
                                    title={`Leave ${activeTeam.name}`}
                                    text="You lose access to its projects. Someone has to invite you to come back."
                                    button="Leave team"
                                    onClick={() => setQuestion({
                                        title: `Leave ${activeTeam.name}?`,
                                        text: 'You lose access to its projects until someone invites you again.',
                                        button: 'Leave team',
                                        run: () => send(`/api/teams/${activeTeam.id}/members/${activeTeam.membership.userId}`, 'You left the team', 'Could not leave the team', leaveScreen),
                                    })}
                                />
                            )}
                            {activeTeam && myRole === 'owner' && (
                                <DangerRow
                                    title={`Delete ${activeTeam.name}`}
                                    text="Removes the team with all its projects and data. This cannot be undone."
                                    button="Delete team"
                                    onClick={() => setQuestion({
                                        title: `Delete ${activeTeam.name}?`,
                                        text: 'All its projects go offline, and the projects, deploys and data are deleted. This cannot be undone.',
                                        button: 'Delete team',
                                        run: () => send(`/api/teams/${activeTeam.id}`, 'Team deleted', 'Could not delete the team', leaveScreen),
                                    })}
                                />
                            )}
                            {!activeTeam && deleteAccount}
                        </div>
                    </Panel>
                </div>

                <div className="grid min-w-0 gap-5 sm:grid-cols-2 lg:grid-cols-1">
                    {activeTeam && canManage && (
                        <Panel tone="night" className="pb-24">
                            <PanelTitle>Invite someone</PanelTitle>
                            <form className="mt-6 grid gap-5" onSubmit={(e) => { e.preventDefault(); sendTeamInvite(activeTeam.id); }}>
                                <div className="grid gap-2">
                                    <Label htmlFor="invite-email">Email address</Label>
                                    <Input id="invite-email" type="email" placeholder="name@example.com" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} required />
                                </div>
                                <div className="grid gap-2">
                                    <Label htmlFor="invite-role">Role</Label>
                                    <NativeSelect id="invite-role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as TeamRole)}>
                                        {PICKABLE.map((role) => <option key={role} value={role}>{ROLES[role].name}</option>)}
                                    </NativeSelect>
                                    <p className="text-sm text-[var(--muted-foreground)]">{ROLES[inviteRole]?.can}</p>
                                </div>
                                <Button type="submit" loading={isInviting} disabled={!inviteEmail}>Send invite</Button>
                            </form>
                        </Panel>
                    )}
                    {activeTeam && profile}
                    {!activeTeam && (
                        <Panel tone="lavender">
                            <PanelTitle>Working with others?</PanelTitle>
                            <p className="mt-4">A team shares its projects. Each person gets a role, from viewer to admin.</p>
                        </Panel>
                    )}
                </div>
            </div>

            <ConfirmationModal
                isOpen={!!question}
                onClose={() => setQuestion(null)}
                onConfirm={answer}
                title={question?.title || ''}
                description={question?.text || ''}
                confirmText={question?.button}
                cancelText="Go back"
                variant="destructive"
                loading={busy}
            />
        </PageBody>
    );
}

function DangerRow({ title, text, button, onClick }: { title: string; text: string; button: string; onClick: () => void }) {
    return (
        <div className="flex flex-wrap items-center justify-between gap-4 py-5 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-64">
                <h3 className="font-bold">{title}</h3>
                <p className="mt-0.5 text-[0.9375rem] text-[var(--muted-foreground)]">{text}</p>
            </div>
            <Button variant="secondary" className="text-[var(--error)]" onClick={onClick}>{button}</Button>
        </div>
    );
}

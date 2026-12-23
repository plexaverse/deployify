'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { EmptyState } from '@/components/EmptyState';
import { Chip, Panel, PanelTitle } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ago } from '@/lib/deployment-view';
import type { GitHubRepo } from '@/types';

const STACKS = ['Next.js', 'Vite', 'Astro', 'Remix', 'Nuxt', 'SvelteKit', 'Bun', 'Docker'];
const PAGE = 12;

export function RepoPicker({ repos, failed, onRetry, onPick }: {
    repos: GitHubRepo[] | null;
    failed: boolean;
    onRetry: () => void;
    onPick: (repo: GitHubRepo) => void;
}) {
    const [search, setSearch] = useState('');
    const [limit, setLimit] = useState(PAGE);
    const text = search.trim().toLowerCase();
    const found = (repos || []).filter((repo) => !text || repo.full_name.toLowerCase().includes(text) || repo.description?.toLowerCase().includes(text));

    return (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="grid min-w-0 gap-5">
                <div className="relative">
                    <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" aria-hidden="true" />
                    <Input type="search" aria-label="Find a repository" placeholder="Find a repository" value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} className="h-12 pl-11" />
                </div>

                {failed ? (
                    <EmptyState title="Your repositories did not load" description="GitHub may be slow, or your sign in may have run out." action={<div className="flex flex-wrap justify-center gap-3"><Button onClick={onRetry}>Try again</Button><Button variant="secondary" onClick={() => { window.location.href = '/api/auth/github'; }}>Connect GitHub again</Button></div>} />
                ) : (
                    <Panel className="!py-3 sm:!py-4">
                        {!repos ? (
                            <div role="status" aria-label="Loading repositories" className="grid gap-3 py-3">
                                {[1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-14 rounded-2xl" />)}
                            </div>
                        ) : found.length === 0 ? (
                            <p className="py-6 text-[var(--muted-foreground)]">{text ? `No repository matches “${search}”.` : 'GitHub shows no repositories for your account.'}</p>
                        ) : (
                            <ul className="divide-y divide-[var(--border)]">
                                {found.slice(0, limit).map((repo) => (
                                    <li key={repo.id} className="flex items-center gap-4 py-4">
                                        <div className="min-w-0 flex-1">
                                            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                                <span className="min-w-0 truncate text-lg font-bold" title={repo.full_name}>{repo.name}</span>
                                                <span className="text-sm text-[var(--muted-foreground)]">{repo.private ? 'Private' : 'Public'}</span>
                                            </p>
                                            <p className="truncate text-[0.9375rem] text-[var(--muted-foreground)]">
                                                {[repo.full_name.split('/')[0], repo.language, `changed ${ago(repo.pushed_at || repo.updated_at)}`].filter(Boolean).join(' · ')}
                                            </p>
                                        </div>
                                        <Button variant="secondary" onClick={() => onPick(repo)} aria-label={`Import ${repo.name}`}>Import</Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {found.length > limit && <Button variant="ghost" size="sm" className="mb-2 mt-3" onClick={() => setLimit(limit + PAGE * 2)}>Show more ({found.length - limit})</Button>}
                    </Panel>
                )}
            </div>

            <Panel tone="night" className="pb-28">
                <PanelTitle>Works with</PanelTitle>
                <div className="mt-5 flex flex-wrap gap-2">{STACKS.map((name) => <Chip key={name}>{name}</Chip>)}</div>
                <p className="mt-5 text-[var(--muted-foreground)]">Anything else runs if the repository has a Dockerfile.</p>
            </Panel>
        </div>
    );
}

'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui/modal';
import { Input } from '@/components/ui/input';
import { useTeam } from '@/contexts/TeamContext';
import { cn } from '@/lib/utils';
import type { Project } from '@/types';

type Entry = { id: string; name: string; note: string; href: string };

const PAGES: Entry[] = [
    { id: 'page-new', name: 'New project', note: 'Page', href: '/new' },
    { id: 'page-projects', name: 'Projects', note: 'Page', href: '/dashboard' },
    { id: 'page-infrastructure', name: 'Infrastructure', note: 'Page', href: '/dashboard/infrastructure' },
    { id: 'page-billing', name: 'Plan and billing', note: 'Page', href: '/billing' },
    { id: 'page-settings', name: 'Settings', note: 'Page', href: '/dashboard/settings' },
];

export function CommandPalette() {
    const router = useRouter();
    const { activeTeam } = useTeam();
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState(0);
    const [projects, setProjects] = useState<Project[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                setIsOpen((open) => !open);
            }
        };
        const onOpen = () => setIsOpen(true);
        document.addEventListener('keydown', onKeyDown);
        window.addEventListener('open-command-palette', onOpen);
        return () => {
            document.removeEventListener('keydown', onKeyDown);
            window.removeEventListener('open-command-palette', onOpen);
        };
    }, []);

    const teamId = activeTeam?.id;
    useEffect(() => {
        if (!isOpen) return;
        let current = true;
        fetch(teamId ? `/api/projects?teamId=${teamId}` : '/api/projects')
            .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`Projects answered ${response.status}`))))
            .then((data) => { if (current) { setProjects(data.projects || []); setFailed(false); } })
            .catch((error) => { console.error(error); if (current) setFailed(true); });
        return () => { current = false; };
    }, [isOpen, teamId]);

    const text = query.trim().toLowerCase();
    const matches = (entry: Entry) => !text || `${entry.name} ${entry.note}`.toLowerCase().includes(text);
    const projectEntries = (projects || []).map((project) => ({ id: `project-${project.id}`, name: project.name, note: project.repoFullName, href: `/dashboard/${project.id}` })).filter(matches);
    const pageEntries = PAGES.filter(matches);
    const entries = [...projectEntries, ...pageEntries];

    const close = () => { setIsOpen(false); setQuery(''); setSelected(0); };
    const open = (entry: Entry | undefined) => {
        if (!entry) return;
        router.push(entry.href);
        close();
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = Math.max(0, Math.min(entries.length - 1, selected + (e.key === 'ArrowDown' ? 1 : -1)));
            setSelected(next);
            document.getElementById(entries[next]?.id)?.scrollIntoView({ block: 'nearest' });
        } else if (e.key === 'Enter') {
            e.preventDefault();
            open(entries[selected]);
        }
    };

    const group = (title: string, list: Entry[], offset: number) => list.length > 0 && (
        <div role="group" aria-label={title}>
            <p className="px-3 pb-1 pt-3 font-mono text-sm text-[var(--muted-foreground)]">{title}</p>
            {list.map((entry, i) => {
                const index = offset + i;
                return (
                    <button
                        key={entry.id}
                        id={entry.id}
                        type="button"
                        role="option"
                        tabIndex={-1}
                        aria-selected={selected === index}
                        onMouseEnter={() => setSelected(index)}
                        onClick={() => open(entry)}
                        className={cn('flex w-full items-baseline justify-between gap-4 rounded-2xl px-3 py-2.5 text-left', selected === index && 'bg-[var(--secondary)]')}
                    >
                        <span className="truncate font-semibold">{entry.name}</span>
                        <span className="min-w-0 truncate text-sm text-[var(--muted-foreground)]">{entry.note}</span>
                    </button>
                );
            })}
        </div>
    );

    return (
        <Modal isOpen={isOpen} onClose={close} title="Go to" size="md">
            <Input
                data-autofocus
                role="combobox"
                aria-label="Search projects and pages"
                aria-expanded="true"
                aria-haspopup="listbox"
                aria-controls="command-results"
                aria-activedescendant={entries[selected]?.id}
                autoComplete="off"
                placeholder="Search projects and pages"
                value={query}
                onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
                onKeyDown={onKeyDown}
            />
            <div id="command-results" role="listbox" aria-label="Results" className="-mx-3 mt-2 max-h-[50vh] overflow-y-auto">
                {group('Projects', projectEntries, 0)}
                {projects === null && <p className="px-3 py-3 text-[var(--muted-foreground)]">{failed ? 'Your projects did not load.' : 'Loading your projects...'}</p>}
                {group('Pages', pageEntries, projectEntries.length)}
                {projects !== null && entries.length === 0 && <p className="px-3 py-3 text-[var(--muted-foreground)]">Nothing found for “{query}”.</p>}
            </div>
        </Modal>
    );
}

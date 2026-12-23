'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui/modal';

const SHORTCUTS = [
    { name: 'Search', keys: ['⌘ or Ctrl', 'K'] },
    { name: 'Projects', keys: ['G', 'P'], then: true },
    { name: 'New project', keys: ['C'] },
    { name: 'This list', keys: ['?'] },
];

export function GlobalShortcuts() {
    const router = useRouter();
    const [isOpen, setIsOpen] = useState(false);

    useEffect(() => {
        let lastKey = '';
        let lastKeyTime = 0;

        const onKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (e.metaKey || e.ctrlKey || e.altKey || target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

            const key = e.key.toLowerCase();
            if (key === '?') {
                setIsOpen((open) => !open);
                return;
            }
            // A dialog is open: a stray key must not leave the page behind it.
            if (document.querySelector('[role="dialog"]')) return;

            if (key === 'c') {
                router.push('/new');
            } else if ((key === 'h' || key === 'p') && lastKey === 'g' && Date.now() - lastKeyTime < 1000) {
                router.push('/dashboard');
            }
            lastKey = key;
            lastKeyTime = Date.now();
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [router]);

    return (
        <Modal isOpen={isOpen} onClose={() => setIsOpen(false)} title="Keyboard shortcuts">
            <dl className="divide-y divide-[var(--border)]">
                {SHORTCUTS.map((shortcut) => (
                    <div key={shortcut.name} className="flex items-center justify-between gap-4 py-3">
                        <dt>{shortcut.name}</dt>
                        <dd className="flex items-center gap-2 text-sm text-[var(--muted-foreground)]">
                            {shortcut.keys.map((key, i) => (
                                <span key={key} className="flex items-center gap-2">
                                    {i > 0 && (shortcut.then ? 'then' : '+')}
                                    <kbd className="rounded-lg border border-[var(--border)] bg-[var(--secondary)] px-2 py-1 font-mono text-[var(--foreground)]">{key}</kbd>
                                </span>
                            ))}
                        </dd>
                    </div>
                ))}
            </dl>
        </Modal>
    );
}

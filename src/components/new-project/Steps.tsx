import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

const STEPS = [
    ['Choose', 'Pick a repository'],
    ['Set up', 'Check the settings'],
    ['Deploy', 'Watch it go live'],
];

export function Steps({ current, done = false }: { current: 1 | 2 | 3; done?: boolean }) {
    return (
        <ol className="grid gap-3 sm:grid-cols-3" aria-label="Steps">
            {STEPS.map(([name, text], i) => {
                const finished = i + 1 < current || (i + 1 === current && done);
                const active = i + 1 === current && !done;
                return (
                    <li
                        key={name}
                        aria-current={active ? 'step' : undefined}
                        className={cn('flex items-center gap-4 rounded-3xl border border-[var(--border)] px-5 py-3.5', active || finished ? 'bg-[var(--card)]' : 'max-sm:hidden')}
                    >
                        <span className={cn(
                            'grid h-9 w-9 shrink-0 place-items-center rounded-full font-semibold',
                            finished ? 'bg-[#00dc82] text-black' : active ? 'bg-[var(--cta)] text-[var(--cta-foreground)]' : 'bg-[var(--secondary)] text-[var(--muted-foreground)]'
                        )}>
                            {finished ? <Check className="h-4 w-4" strokeWidth={2.8} aria-label="Done" /> : i + 1}
                        </span>
                        <span><span className="block font-bold">{name}</span><span className="block text-sm text-[var(--muted-foreground)]">{text}</span></span>
                    </li>
                );
            })}
        </ol>
    );
}

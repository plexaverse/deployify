import Link from 'next/link';
import { Panel } from '@/components/kit';
import { buttonVariants } from '@/components/ui/button';

const STEPS = [
    { title: 'Connect GitHub', text: 'Done. You are signed in.', done: true },
    { title: 'Choose a repo', text: 'Any repo you can see on GitHub.' },
    { title: 'Set it up', text: 'Check the build command and add your variables.' },
    { title: 'Deploy', text: 'The first build runs and your app gets its link.' },
];

/** Shown to an account that has no projects yet. */
export function OnboardingGuide() {
    return (
        <Panel tone="night" className="grid gap-10 pb-28 sm:p-10 sm:pb-36">
            <div className="grid max-w-2xl gap-4">
                <h2 className="text-3xl font-extrabold sm:text-4xl">Put your first app online.</h2>
                <p className="text-lg text-[var(--muted-foreground)]">
                    Choose a repo from GitHub. Deployify builds it and gives you a link. After that, every push deploys by itself.
                </p>
                <div className="mt-2">
                    <Link href="/new" className={buttonVariants({ size: 'lg' })}>Import from GitHub</Link>
                </div>
            </div>
            <ol className="grid gap-6 border-t border-[var(--border)] pt-8 sm:grid-cols-2 xl:grid-cols-4">
                {STEPS.map((step, index) => (
                    <li key={step.title} className="grid content-start gap-1.5">
                        <span className={`font-mono text-sm ${step.done ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]'}`}>
                            {step.done ? 'Done' : `Step ${index + 1}`}
                        </span>
                        <span className="text-lg font-bold">{step.title}</span>
                        <span className="text-[var(--muted-foreground)]">{step.text}</span>
                    </li>
                ))}
            </ol>
        </Panel>
    );
}

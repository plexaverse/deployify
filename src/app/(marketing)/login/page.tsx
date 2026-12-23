import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Database, GitBranch, GitPullRequest, Github, Globe, KeyRound, Rocket, type LucideIcon } from 'lucide-react';
import { Brand, Chip, Panel } from '@/components/kit';
import { buttonVariants } from '@/components/ui/button';
import { getSession } from '@/lib/auth';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Sign in to Deployify' };

interface LoginPageProps {
    searchParams: Promise<{ error?: string | string[] }>;
}

const ORBIT: { icon: LucideIcon; className: string }[] = [
    { icon: Github, className: 'left-[10%] top-[4%] text-white' },
    { icon: GitPullRequest, className: 'right-[1%] top-[22%] text-[#b8b0ff]' },
    { icon: Globe, className: 'left-[2%] bottom-[13%] text-[#00dc82]' },
    { icon: Database, className: 'right-[13%] bottom-[7%] text-[#4fc3ff]' },
];

const ASKS: { icon: LucideIcon; title: string; text: string }[] = [
    { icon: GitBranch, title: 'Your repositories', text: 'To build your code and start a deploy when you push' },
    { icon: KeyRound, title: 'Your name and email', text: 'To create your account' },
];

export default async function LoginPage({ searchParams }: LoginPageProps) {
    // Redirect if already logged in
    const session = await getSession();
    if (session) {
        redirect('/dashboard');
    }

    const { error } = await searchParams;
    const problem = !error
        ? null
        : error === 'signup_closed'
            ? 'New accounts are closed right now. Ask a team owner to invite you, then sign in again.'
            : 'Sign in did not work. Please try again.';

    return (
        <div className="on-dark relative grid min-h-screen grid-rows-[auto_1fr] overflow-hidden bg-black text-[var(--foreground)]">
            <div className="aurora" aria-hidden="true" />
            <div className="relative px-6 pt-8 sm:px-14 sm:pt-11"><Link href="/" aria-label="Deployify home"><Brand /></Link></div>

            <div className="relative grid items-center gap-x-16 gap-y-12 px-4 py-10 sm:px-14 lg:grid-cols-2">
                <div className="hidden h-full flex-col justify-between gap-10 lg:flex">
                    <div aria-hidden="true" className="relative mx-auto aspect-square w-full max-w-[400px]">
                        <div className="absolute inset-0 rounded-full border border-white/10" />
                        <div className="absolute inset-[16%] rounded-full border border-white/10" />
                        <div className="panel-night absolute inset-[27%] grid place-items-center rounded-full"><Rocket className="h-20 w-20" strokeWidth={1.3} /></div>
                        {ORBIT.map(({ icon: Icon, className }) => (
                            <span key={className} className={cn('absolute grid h-[60px] w-[60px] place-items-center rounded-[20px] border border-white/10 bg-[#0d0d12]', className)}><Icon className="h-6 w-6" strokeWidth={1.8} /></span>
                        ))}
                    </div>
                    <div className="grid justify-items-start gap-5">
                        <Chip tone="live">Runs on Google Cloud</Chip>
                        <p className="font-display text-5xl font-extrabold leading-[1.05] tracking-[-0.045em] xl:text-6xl">Push to GitHub.<br />Your app is live.</p>
                        <p className="max-w-lg text-lg leading-relaxed text-[var(--muted-foreground)]">Every commit is built, every pull request gets its own link, and the last good version is one click away.</p>
                    </div>
                </div>

                <main id="main-content" className="mx-auto w-full max-w-[460px]">
                    <Panel tone="night" as="div" className="!px-6 !pb-32 !pt-9 sm:!px-9">
                        <h1 className="text-[2.5rem] font-extrabold leading-tight tracking-[-0.04em]">Sign in</h1>
                        <p className="mt-1 text-[var(--muted-foreground)]">Pick up where you left off</p>

                        {problem && <p role="alert" className="mt-6 rounded-2xl border border-[var(--error)]/40 px-4 py-3 text-[var(--error)]">{problem}</p>}

                        {/* No prefetch: opening this address starts a new sign in and replaces the one under way. */}
                        <Link href="/api/auth/github" prefetch={false} className={cn(buttonVariants({ size: 'lg' }), 'mt-7 w-full gap-3')}>
                            <Github className="h-5 w-5" aria-hidden="true" />
                            Continue with GitHub
                        </Link>

                        <h2 className="mt-9 font-mono text-sm text-[var(--muted-foreground)]">What Deployify asks for</h2>
                        <ul className="mt-4 grid gap-4">
                            {ASKS.map(({ icon: Icon, title, text }) => (
                                <li key={title} className="flex gap-3.5">
                                    <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[#b8b0ff]" aria-hidden="true" />
                                    <span><span className="block font-bold">{title}</span><span className="text-[0.9375rem] text-[var(--foreground)]/85">{text}</span></span>
                                </li>
                            ))}
                        </ul>
                    </Panel>
                    <p className="mt-8 text-center text-[var(--muted-foreground)]">New here? The same button creates your account.</p>
                </main>
            </div>
        </div>
    );
}

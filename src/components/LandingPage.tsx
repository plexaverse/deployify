import Link from 'next/link';
import {
    Activity, Check, Clock, Database, GitBranch, GitPullRequest, Globe, KeyRound, Rocket, RotateCcw, Shield, Terminal, type LucideIcon,
} from 'lucide-react';
import { Brand, Chip, Dot, Eyebrow, IconTile, KeyRow, Panel, Status } from '@/components/kit';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const SALES_EMAIL = process.env.NEXT_PUBLIC_SALES_EMAIL || 'sales@deployify.io';
const WRAP = 'mx-auto w-full max-w-[1240px] px-4 sm:px-8';
const H2 = 'text-balance text-[2.25rem] font-extrabold leading-[1.05] tracking-[-0.045em] sm:text-5xl lg:text-[3.5rem]';

const LINKS = [
    ['#how', 'How it works'],
    ['#databases', 'Databases'],
    ['#operate', 'After the deploy'],
    ['#pricing', 'Pricing'],
];

const FACTS = [
    ['1 push', 'is the whole deploy step'],
    ['8 stacks', 'read from your repo: Next.js, Vite, Astro, Remix, Nuxt, SvelteKit, Bun or a Dockerfile'],
    ['0 idle', 'Cloud Run drops to zero instances when nobody is visiting'],
    ['₹0', 'a month for your first 3 projects'],
];

const FEATURES: { icon: LucideIcon; title: string; text: string }[] = [
    { icon: Terminal, title: 'Logs', text: 'Build logs while it builds, runtime logs once it is live.' },
    { icon: Activity, title: 'Web vitals', text: 'LCP, CLS and page views from the people using your site.' },
    { icon: Shield, title: 'Firewall', text: 'Cloud Armor in front of your app, switched on in settings.' },
    { icon: Clock, title: 'Cron jobs', text: 'Give a path and a schedule. Cloud Scheduler calls it.' },
    { icon: KeyRound, title: 'Environment variables', text: 'One value for production, another for previews.' },
    { icon: Globe, title: 'Custom domains', text: 'Point your domain here and Google issues the certificate.' },
];

const PLANS = [
    { name: 'Free', price: '₹0', rows: ['3', '20', '100', '5 GB'], button: 'Start free' },
    { name: 'Pro', price: '₹1,500', rows: ['10', '1,000', '1,000', '100 GB'], button: 'Choose Pro' },
    { name: 'Team', price: '₹5,000', rows: ['50', '5,000', '5,000', '500 GB'], button: 'Choose Team' },
    { name: 'Enterprise', price: '₹15,000', rows: ['No limit', 'No limit', 'No limit', 'No limit'], button: 'Write to us' },
];
const PLAN_ROWS = ['Projects', 'Deploys', 'Build minutes', 'Bandwidth'];

function SectionHead({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="grid gap-x-10 gap-y-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,3.4fr)]">
            <Eyebrow className="lg:pt-5">{label}</Eyebrow>
            <h2 className={H2}>{children}</h2>
        </div>
    );
}

function MiniRow({ children, className }: { children: React.ReactNode; className?: string }) {
    return <div className={cn('flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-black/55 px-4 py-2 text-[0.9375rem]', className)}>{children}</div>;
}

export default function LandingPage() {
    return (
        <div className="on-dark relative min-h-screen overflow-x-clip bg-black text-[var(--foreground)]">
            <header className="sticky top-0 z-40 border-b border-transparent bg-black/70 backdrop-blur-xl">
                <div className={cn(WRAP, 'flex h-20 items-center justify-between gap-4')}>
                    <Link href="/" aria-label="Deployify home"><Brand /></Link>
                    <nav aria-label="Page" className="hidden rounded-full border border-[var(--border)] bg-[var(--glass-bg)] px-2 py-1 md:flex">
                        {LINKS.map(([href, name]) => (
                            <a key={href} href={href} className="flex min-h-10 items-center rounded-full px-3.5 text-[0.9375rem] font-semibold text-[var(--foreground)]/85 hover:text-[var(--foreground)]">{name}</a>
                        ))}
                    </nav>
                    <Link href="/login" className={buttonVariants({ variant: 'secondary' })}>Log in</Link>
                </div>
            </header>

            <main id="main-content">
                <section className="relative -mt-20 overflow-hidden pt-20">
                    <div className="aurora" aria-hidden="true" />
                    <div className={cn(WRAP, 'relative grid items-center gap-x-16 gap-y-10 py-10 sm:py-16 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]')}>
                        <div className="grid justify-items-start gap-6">
                            <Chip tone="live">Runs on Google Cloud</Chip>
                            <h1 className="text-[2.625rem] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-6xl xl:text-[4.125rem]">
                                Push to GitHub.<br /><span className="text-white/60">Your app is live.</span>
                            </h1>
                            <p className="max-w-[52ch] text-lg leading-relaxed text-[var(--muted-foreground)]">
                                Deployify builds every commit, gives every pull request its own link, and runs your app on Cloud Run. There is no deploy script to write.
                            </p>
                            <div className="flex flex-wrap gap-3">
                                <Link href="/login" className={buttonVariants({ size: 'lg' })}>Start free</Link>
                                <a href="#how" className={buttonVariants({ variant: 'secondary', size: 'lg' })}>See how it works</a>
                            </div>
                            <p className="text-sm text-[var(--muted-foreground)]">Sign in with GitHub · Free plan: 3 projects and 20 deploys a month</p>
                        </div>

                        <div className="relative w-full max-w-[520px] justify-self-center pb-11 pt-[92px] sm:pt-16 lg:justify-self-end">
                            <Panel tone="night" as="div" className="grid gap-4 !pb-14 sm:mr-7">
                                <div>
                                    <p className="font-mono text-[1.375rem] font-semibold tracking-tight">storefront</p>
                                    <p className="text-[0.9375rem] text-[var(--muted-foreground)]">main branch</p>
                                </div>
                                <div>
                                    <p className="text-lg font-bold">Fix rounding in the cart total</p>
                                    <p className="font-mono text-sm text-[var(--muted-foreground)]">3f9a2c1 · pushed by Meera</p>
                                </div>
                                <ol className="grid gap-1" aria-label="Steps of this deploy">
                                    {[['Queued', '3s'], ['Building', '1m 12s'], ['Deploying', '21s'], ['Ready', 'Live']].map(([name, time]) => (
                                        <li key={name} className="flex min-h-10 items-center gap-3">
                                            <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-[#00dc82] text-black"><Check className="h-4 w-4" strokeWidth={2.8} aria-hidden="true" /></span>
                                            <span className="flex-1 font-semibold">{name}</span>
                                            <span className="font-mono text-sm text-[var(--muted-foreground)]">{time}</span>
                                        </li>
                                    ))}
                                </ol>
                                <p className="flex items-baseline gap-2.5 pt-1">
                                    <span className="font-display text-[2.5rem] font-extrabold leading-tight tracking-[-0.03em]">1m 36s</span>
                                    <span className="text-[0.9375rem]">from push to live</span>
                                </p>
                                <div aria-hidden="true" className="flex gap-1">
                                    <span className="h-3 min-w-2 flex-[3] rounded-full bg-[#4fc3ff]" />
                                    <span className="h-3 min-w-2 flex-[72] rounded-full bg-[#b8b0ff]" />
                                    <span className="h-3 min-w-2 flex-[21] rounded-full bg-[#00dc82]" />
                                </div>
                            </Panel>
                            <Panel tone="lavender" as="div" className="!absolute right-0 top-0 w-[min(260px,72%)] !rounded-[28px] !px-5 !py-4">
                                <p className="font-mono text-sm">Pull request 42</p>
                                <p className="font-display text-[1.375rem] font-extrabold tracking-[-0.03em]">Preview is ready</p>
                                <p className="break-words text-sm font-semibold">pr-42.storefront.example.com</p>
                            </Panel>
                            <div className="absolute -left-1 bottom-0 flex items-center gap-3 rounded-3xl border border-[var(--border)] bg-[var(--card)] py-3.5 pl-3.5 pr-5 sm:-left-3.5">
                                <IconTile><RotateCcw aria-hidden="true" /></IconTile>
                                <span><span className="block font-bold">Roll back</span><span className="block text-sm text-[var(--muted-foreground)]">No rebuild needed</span></span>
                            </div>
                        </div>
                    </div>

                    <div className={cn(WRAP, 'relative pb-12 sm:pb-16')}>
                        <Panel as="div" className="grid !p-0 sm:grid-cols-2 lg:grid-cols-4">
                            {FACTS.map(([value, text], i) => (
                                <div key={value} className={cn('grid content-start gap-1.5 border-[var(--border)] px-6 py-6', i > 0 && 'max-sm:border-t', i % 2 === 1 && 'sm:border-l', i > 1 && 'sm:max-lg:border-t', i > 0 && 'lg:border-l')}>
                                    <p className="font-display text-[2.125rem] font-extrabold leading-tight tracking-[-0.03em]">{value}</p>
                                    <p className="text-[0.9375rem] leading-relaxed text-[var(--muted-foreground)]">{text}</p>
                                </div>
                            ))}
                        </Panel>
                    </div>
                </section>

                <section className="relative overflow-hidden py-20 sm:py-28">
                    <div className="aurora opacity-60" aria-hidden="true" />
                    <div className={cn(WRAP, 'relative grid items-center gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]')}>
                        <div className="grid gap-6">
                            <Eyebrow>Why releases go wrong</Eyebrow>
                            <h2 className="text-[2rem] font-extrabold leading-[1.12] tracking-[-0.04em] sm:text-[2.75rem] lg:text-[3.25rem]">
                                Releases break in the part nobody owns: the build script, the server login, the setting someone changed by hand. Deployify replaces it with{' '}
                                <span className="text-[#b8b0ff]">one git push</span>, <span className="text-[#b8b0ff]">a link for every pull request</span> and <span className="text-[#b8b0ff]">a way back</span>.
                            </h2>
                        </div>
                        <Panel as="div">
                            <h3 className="font-mono text-[1.375rem] font-semibold leading-snug tracking-tight">What you stop writing</h3>
                            <ul className="mt-4 divide-y divide-[var(--border)]">
                                {['The Dockerfile', 'The CI workflow', 'The gcloud deploy command', 'The preview environment', 'The traffic switch'].map((item) => (
                                    <li key={item} className="flex min-h-[52px] items-center justify-between gap-3">
                                        <s className="decoration-[var(--muted-foreground)]">{item}</s>
                                        <Dot tone="live" />
                                    </li>
                                ))}
                            </ul>
                            <p className="mt-4 text-[var(--muted-foreground)]">Deployify does these for you.</p>
                        </Panel>
                    </div>
                </section>

                <section id="how" className="scroll-mt-20 py-20 sm:py-28">
                    <div className={cn(WRAP, 'grid gap-12')}>
                        <SectionHead label="How it works">Four steps. You do the first two.</SectionHead>
                        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            <Step title="Connect" text="Sign in with GitHub and pick a repository. Deployify reads the framework from your code.">
                                {[['storefront', 'Next.js'], ['docs', 'Astro'], ['search-api', 'Dockerfile']].map(([name, stack]) => (
                                    <MiniRow key={name}><span className="font-semibold">{name}</span><span className="text-sm">{stack}</span></MiniRow>
                                ))}
                            </Step>
                            <Step title="Push" text="Commit the way you already do. Every push to your main branch becomes a release.">
                                <MiniRow className="font-mono text-sm">$ git push origin main</MiniRow>
                                <MiniRow><Status tone="warn">Building</Status><span className="font-mono text-sm">3f9a2c1</span></MiniRow>
                            </Step>
                            <Step title="Preview" text="Every pull request gets its own link, so a review is a click and not a checkout.">
                                <MiniRow className="!justify-start"><GitPullRequest className="h-5 w-5 shrink-0 text-[#b8b0ff]" aria-hidden="true" /><span className="min-w-0"><span className="block font-semibold">Faster product images</span><span className="block text-sm">Pull request 42</span></span></MiniRow>
                                <MiniRow className="break-all text-sm font-semibold">pr-42.storefront.example.com</MiniRow>
                            </Step>
                            <Step title="Scale" text="Cloud Run adds instances when traffic arrives and removes them when it leaves.">
                                <div aria-hidden="true" className="flex h-24 items-end gap-1.5">
                                    {[4, 4, 20, 36, 60, 86, 100, 84, 58, 34, 16, 4].map((height, i) => <span key={i} className="flex-1 rounded-[5px] bg-[#b8b0ff]" style={{ height: `${height}%`, opacity: height > 4 ? 1 : 0.45 }} />)}
                                </div>
                                <p className="text-[0.9375rem] font-semibold">0 to 8 instances, then back to 0</p>
                            </Step>
                        </ol>
                    </div>
                </section>

                <section id="databases" className="scroll-mt-20 py-16 sm:py-24">
                    <div className={WRAP}>
                        <Panel tone="blue" as="div" className="grid items-center gap-x-14 gap-y-10 !p-6 sm:!p-14 lg:grid-cols-2">
                            <div className="grid justify-items-start gap-5">
                                <Eyebrow>Databases</Eyebrow>
                                <h2 className={H2}>Your database branches with your code.</h2>
                                <p className="text-lg leading-relaxed text-[var(--muted-foreground)]">Open a pull request and it gets a database of its own. Close it and that database is removed. So nobody has to test on production.</p>
                                <div className="flex flex-wrap gap-2">
                                    {['Cloud SQL', 'AlloyDB', 'Firestore', 'MongoDB', 'Redis', 'Neon', 'Supabase'].map((name) => <Chip key={name}>{name}</Chip>)}
                                </div>
                            </div>
                            <ul className="grid gap-2.5">
                                {([
                                    ['shop', 'Production · main branch', 'live', 'Live'],
                                    ['shop_pr42', 'Faster product images', 'info', 'Open'],
                                    ['shop_pr43', 'Save the cart for later', 'info', 'Open'],
                                    ['shop_pr41', 'Pull request closed', 'error', 'Removed'],
                                ] as const).map(([name, note, tone, state], i) => (
                                    <li key={name} className={cn('flex items-center gap-4 rounded-3xl border border-white/10 bg-white/[0.07] px-5 py-3.5', i > 0 && 'ml-6 sm:ml-8')}>
                                        {i === 0 ? <Database className="h-5 w-5 shrink-0 text-[#4fc3ff]" aria-hidden="true" /> : <GitBranch className="h-5 w-5 shrink-0 text-[#4fc3ff]" aria-hidden="true" />}
                                        <span className="min-w-0 flex-1"><span className="block truncate font-mono font-semibold">{name}</span><span className="block truncate text-sm text-[var(--muted-foreground)]">{note}</span></span>
                                        <Status tone={tone}>{state}</Status>
                                    </li>
                                ))}
                            </ul>
                        </Panel>
                    </div>
                </section>

                <section id="operate" className="scroll-mt-20 py-20 sm:py-28">
                    <div className={cn(WRAP, 'grid gap-12')}>
                        <SectionHead label="After the deploy">Ready for a bad day.</SectionHead>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            <Panel tone="corner" as="div" className="grid items-center gap-x-14 gap-y-8 sm:col-span-2 sm:!p-12 lg:col-span-3 lg:grid-cols-2">
                                <div>
                                    <h3 className="font-display text-[1.875rem] font-extrabold leading-[1.1] tracking-[-0.035em] sm:text-4xl">Roll back without a rebuild.</h3>
                                    <p className="mt-4 text-lg leading-relaxed text-[var(--foreground)]/80">The last good version is still there. Deployify points your visitors back at it, so there is nothing to build and nothing to wait for.</p>
                                </div>
                                <div className="grid gap-3">
                                    {([['Add gift cards at checkout', 'Latest release, rolled back', 0], ['Fix rounding in the cart total', 'Previous release, now serving visitors', 100]] as const).map(([title, note, percent]) => (
                                        <div key={title} className="grid gap-3 rounded-3xl border border-[var(--border)] bg-black/60 px-5 py-4">
                                            <div className="flex items-center justify-between gap-4">
                                                <span className="min-w-0"><span className="block font-semibold">{title}</span><span className="block text-sm text-[var(--muted-foreground)]">{note}</span></span>
                                                <span className="font-display text-2xl font-extrabold tracking-[-0.03em]">{percent}%</span>
                                            </div>
                                            <div aria-hidden="true" className="h-1.5 rounded-full bg-white/15"><div className="h-1.5 rounded-full bg-[#00dc82]" style={{ width: `${percent}%` }} /></div>
                                        </div>
                                    ))}
                                </div>
                            </Panel>
                            {FEATURES.map(({ icon: Icon, title, text }) => (
                                <Panel key={title} as="div">
                                    <IconTile><Icon aria-hidden="true" /></IconTile>
                                    <h3 className="mt-5 text-xl font-bold">{title}</h3>
                                    <p className="mt-1.5 leading-relaxed text-[var(--muted-foreground)]">{text}</p>
                                </Panel>
                            ))}
                        </div>
                    </div>
                </section>

                <section id="pricing" className="scroll-mt-20 py-20 sm:py-28">
                    <div className={cn(WRAP, 'grid gap-12')}>
                        <SectionHead label="Pricing">Start at ₹0. Move up when you outgrow it.</SectionHead>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            {PLANS.map((plan) => {
                                const main = plan.name === 'Pro';
                                const style = cn(buttonVariants({ variant: main ? 'primary' : 'secondary' }), 'w-full', main && '!bg-[#0b0830] !text-white');
                                return (
                                    <Panel key={plan.name} as="div" tone={main ? 'lavender' : 'ink'} className="flex flex-col">
                                        <h3 className="font-mono text-xl font-semibold">{plan.name}</h3>
                                        <p className="mt-2 flex flex-wrap items-baseline gap-x-2"><span className="font-display text-[2.5rem] font-extrabold leading-tight tracking-[-0.04em]">{plan.price}</span><span className="text-[0.9375rem] text-[var(--muted-foreground)]">a month</span></p>
                                        <div className="mb-7 mt-3 divide-y divide-[var(--border)]">
                                            {plan.rows.map((value, i) => <KeyRow key={PLAN_ROWS[i]} name={PLAN_ROWS[i]} className="py-3">{value}</KeyRow>)}
                                        </div>
                                        <div className="mt-auto">
                                            {plan.name === 'Enterprise'
                                                ? <a href={`mailto:${SALES_EMAIL}?subject=${encodeURIComponent('Enterprise plan enquiry')}`} className={style}>{plan.button}</a>
                                                : <Link href="/login" className={style}>{plan.button}</Link>}
                                        </div>
                                    </Panel>
                                );
                            })}
                        </div>
                    </div>
                </section>

                <section className="relative overflow-hidden py-28 sm:py-40">
                    <div className="aurora" aria-hidden="true" />
                    <div className={cn(WRAP, 'relative grid justify-items-center gap-7 text-center')}>
                        <Rocket className="h-12 w-12 text-[#b8b0ff]" strokeWidth={1.6} aria-hidden="true" />
                        <h2 className="text-[2.75rem] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-7xl">Your next push<br />could go live.</h2>
                        <div className="flex flex-wrap justify-center gap-3">
                            <Link href="/login" className={buttonVariants({ size: 'lg' })}>Start free</Link>
                            <a href="#pricing" className={buttonVariants({ variant: 'secondary', size: 'lg' })}>See the plans</a>
                        </div>
                        <p className="text-sm text-[var(--muted-foreground)]">The storefront project, its commits and its figures are sample content.</p>
                    </div>
                </section>
            </main>

            <footer className="border-t border-[var(--border)] py-14">
                <div className={cn(WRAP, 'flex flex-wrap items-start justify-between gap-x-16 gap-y-10')}>
                    <div className="max-w-xs">
                        <Brand />
                        <p className="mt-4 leading-relaxed text-[var(--muted-foreground)]">Git push deploys for your team, on Google Cloud.</p>
                    </div>
                    <nav aria-label="Footer" className="flex flex-wrap gap-x-7 gap-y-3 text-[0.9375rem]">
                        {LINKS.map(([href, name]) => <a key={href} href={href} className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]">{name}</a>)}
                        <Link href="/login" className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]">Log in</Link>
                    </nav>
                </div>
                <p className={cn(WRAP, 'mt-12 text-sm text-[var(--muted-foreground)]')}>© {new Date().getFullYear()} Deployify</p>
            </footer>
        </div>
    );
}

function Step({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
    return (
        <Panel tone="night" as="li" className="flex min-h-[360px] flex-col !pb-10">
            <h3 className="font-mono text-[1.375rem] font-semibold tracking-tight">{title}</h3>
            <p className="mb-8 mt-2.5 leading-relaxed text-[var(--foreground)]/80">{text}</p>
            <div className="mt-auto grid gap-2.5">{children}</div>
        </Panel>
    );
}

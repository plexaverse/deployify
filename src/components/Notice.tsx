import Link from 'next/link';
import { Brand, Panel } from '@/components/kit';

/** A full page with one message: errors, missing pages, invites. */
export function Notice({ title, text, children, foot }: { title: React.ReactNode; text: React.ReactNode; children?: React.ReactNode; foot?: React.ReactNode }) {
    return (
        <div className="on-dark relative flex min-h-screen flex-col overflow-hidden bg-black text-[var(--foreground)]">
            <div className="aurora" aria-hidden="true" />
            <div className="relative p-6 sm:p-10"><Link href="/" aria-label="Deployify home"><Brand /></Link></div>
            <main id="main-content" className="relative flex flex-1 items-center justify-center px-4 pb-24 pt-6">
                <Panel tone="night" className="w-full max-w-lg !px-7 !pb-28 !pt-10 text-center sm:!px-12">
                    <h1 className="text-balance break-words text-4xl font-extrabold leading-[1.05] tracking-[-0.045em] sm:text-5xl">{title}</h1>
                    <p className="mx-auto mt-5 max-w-sm text-lg leading-relaxed text-[var(--muted-foreground)]">{text}</p>
                    {children && <div className="mt-8 flex flex-col items-center gap-4">{children}</div>}
                    {foot && <p className="mt-6 text-sm text-[var(--foreground)]/80">{foot}</p>}
                </Panel>
            </main>
        </div>
    );
}

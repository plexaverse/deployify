'use client';

import { usePathname } from 'next/navigation';

/** Fades each page in. Plain CSS, so the page is readable even before (or without) JavaScript. */
export function PageTransition({ children }: { children: React.ReactNode }) {
    return <div key={usePathname()} className="w-full animate-fade-in">{children}</div>;
}

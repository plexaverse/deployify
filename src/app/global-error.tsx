'use client';

import { useEffect } from 'react';
import './globals.css';

// The root layout failed, so nothing from it can be used here: no fonts, no theme, no links to it.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error(error);
    }, [error]);

    return (
        <html lang="en" className="dark">
            <body className="bg-black text-white antialiased">
                <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-5 px-6 text-center">
                    <h1 className="text-4xl font-extrabold tracking-tight">Deployify did not load.</h1>
                    <p className="text-lg text-white/70">Your projects are not affected. Please try again.</p>
                    <button type="button" onClick={() => reset()} className="h-12 rounded-full bg-white px-7 font-semibold text-black">Try again</button>
                    {error.digest && <p className="font-mono text-sm text-white/60">{error.digest}</p>}
                </main>
            </body>
        </html>
    );
}

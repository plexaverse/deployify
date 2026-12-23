'use client';

import { useEffect } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { PageBody } from '@/components/kit';
import { Button } from '@/components/ui/button';

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error(error);
    }, [error]);

    return (
        <PageBody>
            <EmptyState title="This page broke" description="Your projects are not affected. Trying again often helps." action={<Button onClick={() => reset()}>Try again</Button>}>
                {error.digest && <p className="font-mono text-sm text-[var(--muted-foreground)]">{error.digest}</p>}
            </EmptyState>
        </PageBody>
    );
}

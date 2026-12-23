'use client';

import { useEffect } from 'react';
import { Notice } from '@/components/Notice';
import { Button } from '@/components/ui/button';

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error(error);
    }, [error]);

    return (
        <Notice title="This page broke." text="Your projects are not affected. Trying again often helps." foot={error.digest && <>If you write to us, add this code: <span className="font-mono">{error.digest}</span></>}>
            <Button size="lg" onClick={() => reset()}>Try again</Button>
        </Notice>
    );
}

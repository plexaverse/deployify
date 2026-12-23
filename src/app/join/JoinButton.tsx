'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';

export default function JoinButton({ token }: { token: string }) {
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const router = useRouter();

    const handleJoin = async () => {
        setIsLoading(true);
        setError(null);

        try {
            const response = await fetch('/api/invites/accept', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token }),
            });

            if (!response.ok) {
                const data = await response.json().catch(() => ({}));
                throw new Error(data.error || 'You could not be added to the team. Please try again.');
            }

            router.push('/dashboard');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
            setIsLoading(false);
        }
    };

    return (
        <>
            {error && <p role="alert" className="text-[var(--error)]">{error}</p>}
            <Button size="lg" onClick={handleJoin} loading={isLoading}>Accept invite</Button>
        </>
    );
}

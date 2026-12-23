'use client';

import { useEffect, useState } from 'react';
import { Chip } from '@/components/kit';

/** How many people are on the site right now. Hidden until the first answer arrives. */
export function RealtimeVisitors({ projectId }: { projectId: string }) {
    const [visitors, setVisitors] = useState<number | null>(null);

    useEffect(() => {
        const load = async () => {
            try {
                const response = await fetch(`/api/v1/analytics/${projectId}/realtime`);
                if (response.ok) setVisitors((await response.json()).visitors ?? 0);
            } catch (error) {
                console.error('Failed to fetch realtime stats:', error);
            }
        };
        load();
        const interval = setInterval(load, 30000);
        return () => clearInterval(interval);
    }, [projectId]);

    if (visitors === null) return null;
    return <Chip tone={visitors > 0 ? 'live' : 'idle'} pulse={visitors > 0}>{visitors} on the site now</Chip>;
}

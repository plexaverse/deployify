'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

interface BuildLogViewerProps {
    logs: string | null;
    status?: string;
    loading: boolean;
    error: string | null;
    onRetry?: () => void;
}

export function BuildLogViewer({ logs, status, loading, error, onRetry }: BuildLogViewerProps) {
    const boxRef = useRef<HTMLDivElement>(null);
    const followRef = useRef(true);
    const [copied, setCopied] = useState(false);

    // Follow new lines, but leave the reader alone once they have scrolled up.
    useEffect(() => {
        const box = boxRef.current;
        if (box && followRef.current) box.scrollTop = box.scrollHeight;
    }, [logs]);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(logs || '');
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast.error('Could not copy the log');
        }
    };

    return (
        <div className="on-dark relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[20px] border border-[var(--border)] bg-[var(--terminal-bg)] text-[var(--foreground)]">
            {logs && (
                <Button variant="secondary" size="sm" onClick={copy} className="absolute right-3 top-3 z-10 gap-2 bg-[#1c1c24]">
                    {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                    {copied ? 'Copied' : 'Copy'}
                </Button>
            )}
            <div
                ref={boxRef}
                onScroll={(e) => {
                    const box = e.currentTarget;
                    followRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
                }}
                tabIndex={0}
                role="log"
                aria-label="Build log"
                className="min-h-0 flex-1 overflow-y-auto p-4 font-mono text-[0.8125rem] leading-[1.75] sm:p-5"
            >
                {loading && !logs && (
                    <div className="grid gap-3 pt-1" aria-label="Loading the log">
                        {[70, 90, 55, 80, 65, 85].map((width) => <Skeleton key={width} className="h-3" style={{ width: `${width}%` }} />)}
                    </div>
                )}

                {!logs && !loading && !error && (
                    <p className="text-[var(--muted-foreground)]">
                        {status === 'queued' || status === 'building' ? 'Waiting for the first line...' : 'There is no log for this deploy.'}
                    </p>
                )}

                {logs?.split('\n').map((line, i) => (
                    <div key={i} className="flex gap-4">
                        <span className="w-9 shrink-0 select-none text-right text-white/45">{i + 1}</span>
                        <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-white/85">{line || '\u00A0'}</span>
                    </div>
                ))}

                {error && (
                    <div className="flex flex-col items-start gap-4 text-[var(--error)]">
                        <p className="whitespace-pre-wrap break-words">{error}</p>
                        {onRetry && <Button variant="secondary" size="sm" onClick={onRetry}>Load the log again</Button>}
                    </div>
                )}
            </div>
        </div>
    );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, Check, Copy, Pause, Play, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Chip } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Skeleton } from '@/components/ui/skeleton';
import { parseLogEntry, type LogEntry } from '@/lib/logging/parser';
import { cn } from '@/lib/utils';

interface LogViewerProps {
    projectId: string;
    revision?: string;
}

type LogTab = 'runtime' | 'system' | 'build';

const LEVELS = [
    { value: 'INFO', label: 'Info' },
    { value: 'WARNING', label: 'Warning' },
    { value: 'ERROR', label: 'Error' },
];

function levelColor(severity: string): string {
    switch (severity?.toUpperCase()) {
        case 'ERROR':
        case 'CRITICAL':
        case 'EMERGENCY':
        case 'ALERT':
            return 'text-[var(--error)]';
        case 'WARNING':
            return 'text-[var(--warning)]';
        case 'INFO':
        case 'NOTICE':
            return 'text-[var(--info)]';
        default:
            return 'text-white/55';
    }
}

function clock(isoString: string): string {
    const date = new Date(isoString);
    return Number.isNaN(date.getTime())
        ? isoString
        : date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 });
}

const lineText = (log: LogEntry) => log.textPayload || (log.jsonPayload ? JSON.stringify(log.jsonPayload) : '');

export function LogViewer({ projectId, revision }: LogViewerProps) {
    const [activeTab, setActiveTab] = useState<LogTab>('runtime');
    const [logs, setLogs] = useState<LogEntry[]>([]);
    const [isConnected, setIsConnected] = useState(false);
    const [isPaused, setIsPaused] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [severityFilter, setSeverityFilter] = useState<Set<string>>(new Set());

    const containerRef = useRef<HTMLDivElement>(null);
    const [shouldAutoScroll, setShouldAutoScroll] = useState(true);
    const [isLoading, setIsLoading] = useState(true);

    const isPausedRef = useRef(isPaused);
    useEffect(() => { isPausedRef.current = isPaused; }, [isPaused]);

    // Reset logs when tab changes
    useEffect(() => {
        const timeoutId = setTimeout(() => {
            setLogs([]);
            setIsLoading(true);
            setError(null);
            setShouldAutoScroll(true);
        }, 0);
        return () => clearTimeout(timeoutId);
    }, [activeTab]);

    useEffect(() => {
        let url = `/api/projects/${projectId}/logs?stream=true&type=${activeTab}`;
        if (revision && activeTab !== 'build') {
            url += `&revision=${revision}`;
        }

        const eventSource = new EventSource(url);

        eventSource.onopen = () => {
            setIsConnected(true);
            setError(null);
            setIsLoading(false);
        };

        eventSource.onmessage = (event) => {
            if (isPausedRef.current) return;
            setIsLoading(false);

            try {
                const result = parseLogEntry(event.data);

                if (!result) return; // Parse error

                // Check if it's an error message from server
                if ('error' in result) {
                    console.error('Server sent error:', result.error);
                    setError(result.error);
                    return;
                }

                const data = result as LogEntry;

                setLogs(prev => {
                    // Avoid duplicates if needed
                    const exists = prev.some(l => l.insertId === data.insertId && l.timestamp === data.timestamp);
                    if (exists) return prev;
                    return [...prev, data];
                });
            } catch (e) {
                console.error('Failed to parse log entry:', e);
            }
        };

        eventSource.onerror = (e) => {
            console.error('EventSource error:', e);
            setIsConnected(false);
            // Don't set isLoading to true here as we might have logs already
        };

        eventSource.addEventListener('error', (e: MessageEvent) => {
            if (e.data) {
                try {
                    const errData = JSON.parse(e.data);
                    if (errData.error) {
                        setError(errData.error);
                    }
                } catch { }
            }
        });

        return () => {
            eventSource.close();
        };
    }, [projectId, revision, activeTab]);

    // Auto-scroll logic
    useEffect(() => {
        const box = containerRef.current;
        if (shouldAutoScroll && box) box.scrollTop = box.scrollHeight;
    }, [logs, shouldAutoScroll]);

    const handleScroll = () => {
        if (!containerRef.current) return;
        const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
        // If user scrolls up, disable auto-scroll
        const isAtBottom = scrollHeight - scrollTop - clientHeight < 50;
        setShouldAutoScroll(isAtBottom);
    };

    const clearLogs = () => setLogs([]);

    const [copied, setCopied] = useState(false);
    const copyLogs = async () => {
        const text = filteredLogs.map((log) => `[${clock(log.timestamp)}] ${log.severity.padEnd(7)} ${lineText(log)}`).join('\n');
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast.error('Could not copy the logs');
        }
    };

    const toggleSeverityFilter = (severity: string) => {
        const next = new Set(severityFilter);
        if (next.has(severity)) {
            next.delete(severity);
        } else {
            next.add(severity);
        }
        setSeverityFilter(next);
    };

    const filteredLogs = logs.filter(log => {
        // Severity filter
        if (severityFilter.size > 0 && !severityFilter.has(log.severity)) {
            return false;
        }

        // Text search filter
        if (searchQuery) {
            const query = searchQuery.toLowerCase();
            const textContent = log.textPayload?.toLowerCase() || '';
            const jsonContent = log.jsonPayload ? JSON.stringify(log.jsonPayload).toLowerCase() : '';
            return textContent.includes(query) || jsonContent.includes(query);
        }

        return true;
    });

    const tool = 'gap-2 text-[var(--muted-foreground)] hover:text-[var(--foreground)]';

    return (
        <div className="grid gap-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <SegmentedControl
                    options={[{ value: 'runtime', label: 'Runtime' }, { value: 'system', label: 'System' }, { value: 'build', label: 'Build' }]}
                    value={activeTab}
                    onChange={(value) => setActiveTab(value as LogTab)}
                />
                <Chip tone={isPaused ? 'warn' : isConnected ? 'live' : 'idle'} pulse={isConnected && !isPaused}>
                    {isPaused ? 'Paused' : isConnected ? 'Live' : 'Not connected'}
                </Chip>
            </div>

            <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-52 flex-1">
                    <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" aria-hidden="true" />
                    <Input type="text" placeholder="Find in the logs" aria-label="Find in the logs" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-11 pr-12" />
                    {searchQuery && (
                        <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search" className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-[var(--muted-foreground)] hover:text-[var(--foreground)]">
                            <X className="h-4 w-4" />
                        </button>
                    )}
                </div>
                <div className="flex gap-2" role="group" aria-label="Show only">
                    {LEVELS.map((level) => {
                        const on = severityFilter.has(level.value);
                        return (
                            <button
                                key={level.value}
                                type="button"
                                aria-pressed={on}
                                onClick={() => toggleSeverityFilter(level.value)}
                                className={cn('h-10 rounded-full border px-4 text-sm font-semibold transition-colors', on ? 'nav-active border-transparent' : 'border-[var(--border)] text-[var(--muted-foreground)] hover:border-[var(--border-hover)] hover:text-[var(--foreground)]')}
                            >
                                {level.label}
                            </button>
                        );
                    })}
                </div>
                <div className="flex">
                    <Button variant="ghost" size="sm" className={tool} onClick={() => setIsPaused(!isPaused)}>
                        {isPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                        {isPaused ? 'Resume' : 'Pause'}
                    </Button>
                    <Button variant="ghost" size="sm" className={tool} onClick={copyLogs} disabled={filteredLogs.length === 0}>
                        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                        {copied ? 'Copied' : 'Copy'}
                    </Button>
                    <Button variant="ghost" size="sm" className={tool} onClick={clearLogs} disabled={logs.length === 0}>
                        <Trash2 className="h-4 w-4" />
                        Clear
                    </Button>
                </div>
            </div>

            {error && <p role="alert" className="rounded-2xl border border-[var(--error)]/35 bg-[var(--error-bg)] px-5 py-3 text-[var(--error)]">{error}</p>}

            <div className="on-dark relative overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--terminal-bg)] text-[var(--foreground)]">
                <div
                    ref={containerRef}
                    onScroll={handleScroll}
                    tabIndex={0}
                    role="log"
                    aria-label="Logs"
                    className="h-[60vh] min-h-[360px] overflow-y-auto p-4 font-mono text-[0.8125rem] leading-[1.75] sm:p-6"
                >
                    {logs.length === 0 && isLoading && (
                        <div className="grid gap-3 pt-1" aria-label="Connecting">
                            {[60, 85, 50, 75, 65].map((width) => <Skeleton key={width} className="h-3" style={{ width: `${width}%` }} />)}
                        </div>
                    )}
                    {logs.length === 0 && !isLoading && (
                        <p className="text-[var(--muted-foreground)]">
                            {isConnected ? 'Connected. New lines will appear here.' : 'Not connected. The page keeps trying by itself.'}
                        </p>
                    )}
                    {logs.length > 0 && filteredLogs.length === 0 && <p className="text-[var(--muted-foreground)]">No line matches this filter.</p>}
                    {filteredLogs.map((log, index) => (
                        <div key={log.insertId || index} className="grid grid-cols-[auto_1fr] gap-x-4 sm:grid-cols-[100px_76px_minmax(0,1fr)]">
                            <span className="text-white/50">{clock(log.timestamp)}</span>
                            <span className={levelColor(log.severity)}>{log.severity.charAt(0) + log.severity.slice(1).toLowerCase()}</span>
                            <span className="col-span-2 min-w-0 whitespace-pre-wrap break-words text-white/85 sm:col-span-1">{lineText(log)}</span>
                        </div>
                    ))}
                </div>
                {!shouldAutoScroll && logs.length > 0 && (
                    <Button size="sm" className="absolute bottom-4 right-4 gap-2" onClick={() => setShouldAutoScroll(true)}>
                        <ArrowDown className="h-4 w-4" />
                        Newest
                    </Button>
                )}
            </div>
        </div>
    );
}

import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { IconTile } from '@/components/kit';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
    title: string;
    description?: React.ReactNode;
    icon?: LucideIcon;
    action?: React.ReactNode;
    children?: React.ReactNode;
    className?: string;
}

export function EmptyState({ title, description, icon: Icon, action, children, className }: EmptyStateProps) {
    return (
        <div className={cn('flex flex-col items-center gap-5 rounded-3xl border border-dashed border-[var(--border-hover)] px-6 py-14 text-center', className)}>
            {Icon && <IconTile><Icon /></IconTile>}
            <div className="grid max-w-md gap-2">
                <h3 className="font-mono text-xl font-semibold tracking-tight">{title}</h3>
                {description && <div className="leading-relaxed text-[var(--muted-foreground)]">{description}</div>}
            </div>
            {children}
            {action}
        </div>
    );
}

import React from 'react';
import { cn } from '@/lib/utils';

interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
    variant?: 'default' | 'secondary' | 'outline' | 'destructive' | 'success' | 'warning' | 'info' | 'error';
}

export function Badge({ className, variant = 'default', ...props }: BadgeProps) {
    const variants = {
        default: 'border-transparent bg-[var(--primary)] text-[var(--primary-foreground)]',
        secondary: 'border-transparent bg-[var(--secondary)] text-[var(--secondary-foreground)]',
        destructive: 'border-transparent bg-[var(--error-bg)] text-[var(--error)]',
        outline: 'text-[var(--foreground)] border-[var(--border)]',
        success: 'border-transparent bg-[var(--success-bg)] text-[var(--success)]',
        warning: 'border-transparent bg-[var(--warning-bg)] text-[var(--warning)]',
        info: 'border-transparent bg-[var(--info-bg)] text-[var(--info)]',
        error: 'border-transparent bg-[var(--error-bg)] text-[var(--error)]',
    };

    return (
        <div
            className={cn(
                'inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold',
                variants[variant],
                className
            )}
            {...props}
        />
    );
}

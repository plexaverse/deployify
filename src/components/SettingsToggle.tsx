import React from 'react';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

interface SettingsToggleProps {
    id: string;
    title: string;
    description: React.ReactNode;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    className?: string;
    disabled?: boolean;
}

/** A setting with its name and explanation on the left and the switch on the right. */
export function SettingsToggle({ id, title, description, checked, onCheckedChange, className, disabled }: SettingsToggleProps) {
    return (
        <div className={cn('flex items-center justify-between gap-6 border-b border-[var(--border)] py-4 first:pt-0 last:border-0 last:pb-0', disabled && 'opacity-50', className)}>
            <label htmlFor={id} className={cn('min-w-0 flex-1', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}>
                <span className="block font-semibold">{title}</span>
                <span className="mt-0.5 block text-[0.9375rem] text-[var(--muted-foreground)]">{description}</span>
            </label>
            <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
        </div>
    );
}

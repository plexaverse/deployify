import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export const buttonVariants = ({
    variant = 'primary',
    size = 'md',
    className
}: {
    variant?: ButtonVariant,
    size?: ButtonSize,
    className?: string
}) => {
    const variants = {
        primary: 'bg-[var(--cta)] text-[var(--cta-foreground)] hover:opacity-90',
        secondary: 'bg-[var(--secondary)] text-[var(--foreground)] border border-[var(--border)] hover:border-[var(--border-hover)]',
        outline: 'border border-[var(--border)] bg-[var(--secondary)] text-[var(--foreground)] hover:border-[var(--border-hover)]',
        ghost: 'text-[var(--foreground)] hover:bg-[var(--secondary)]',
        destructive: 'bg-[var(--destructive)] text-[var(--destructive-foreground)] hover:opacity-90',
    };

    const sizes = {
        sm: 'h-9 px-4 text-sm',
        md: 'h-11 px-5',
        lg: 'h-13 px-7',
        icon: 'h-10 w-10',
    };

    return cn(
        'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full text-[0.9375rem] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--primary)] focus-visible:ring-offset-2 ring-offset-[var(--background)] disabled:pointer-events-none disabled:opacity-50',
        variants[variant],
        sizes[size],
        className
    );
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant;
    size?: ButtonSize;
    loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    ({ className, variant = 'primary', size = 'md', loading, children, disabled, ...props }, ref) => {
        return (
            <button
                ref={ref}
                className={buttonVariants({ variant, size, className })}
                disabled={disabled || loading}
                {...props}
            >
                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {children}
            </button>
        );
    }
);
Button.displayName = 'Button';

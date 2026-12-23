'use client';

import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { Portal } from '@/components/ui/portal';
import { cn } from '@/lib/utils';

const WIDTH = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' };

/** Open dialogs, oldest first. Only the newest one reacts to Escape and Tab. */
const openDialogs: string[] = [];

interface ModalProps {
    isOpen: boolean;
    onClose: () => void;
    title: React.ReactNode;
    /** One line under the title. */
    lead?: React.ReactNode;
    children?: React.ReactNode;
    footer?: React.ReactNode;
    size?: keyof typeof WIDTH;
    /** Stops closing while something is being saved. */
    busy?: boolean;
    className?: string;
    bodyClassName?: string;
}

/** A dialog: traps focus, closes on Escape or a click outside, and gives focus back when it closes. */
export function Modal({ isOpen, onClose, title, lead, children, footer, size = 'sm', busy = false, className, bodyClassName }: ModalProps) {
    const panelRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef(onClose);
    const titleId = useId();
    const leadId = useId();

    // Callers pass inline functions. Keeping the newest one in a ref stops every keystroke in a
    // form from running the focus effect again and pulling the cursor out of the field.
    useEffect(() => {
        closeRef.current = busy ? () => {} : onClose;
    }, [onClose, busy]);

    useEffect(() => {
        if (!isOpen) return;

        const previouslyFocused = document.activeElement as HTMLElement | null;
        const panel = panelRef.current;
        openDialogs.push(titleId);

        const focusable = () =>
            Array.from(
                panel?.querySelectorAll<HTMLElement>(
                    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
                ) ?? []
            );

        if (!panel?.contains(document.activeElement)) {
            (panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel)?.focus();
        }

        const onKeyDown = (e: KeyboardEvent) => {
            if (openDialogs[openDialogs.length - 1] !== titleId) return;
            if (e.key === 'Escape') {
                e.stopPropagation();
                closeRef.current();
                return;
            }
            if (e.key !== 'Tab') return;

            const items = focusable();
            if (items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];
            const active = document.activeElement;

            if (e.shiftKey && (active === first || active === panel)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && active === last) {
                e.preventDefault();
                first.focus();
            }
        };

        document.addEventListener('keydown', onKeyDown, true);
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        return () => {
            openDialogs.splice(openDialogs.lastIndexOf(titleId), 1);
            document.removeEventListener('keydown', onKeyDown, true);
            document.body.style.overflow = previousOverflow;
            previouslyFocused?.focus?.();
        };
    }, [isOpen, titleId]);

    if (!isOpen) return null;

    return (
        <Portal>
            <div
                className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-3 backdrop-blur-sm sm:p-6"
                onMouseDown={(e) => { if (e.target === e.currentTarget) closeRef.current(); }}
            >
                <div
                    ref={panelRef}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby={titleId}
                    aria-describedby={lead ? leadId : undefined}
                    tabIndex={-1}
                    className={cn(
                        'flex max-h-[90vh] w-full flex-col overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--popover)] text-[var(--popover-foreground)] shadow-[var(--shadow-lg)] outline-none animate-fade-in',
                        WIDTH[size],
                        className
                    )}
                >
                    <div className="flex items-start justify-between gap-4 px-5 pt-5 sm:px-7 sm:pt-7">
                        <div className="min-w-0">
                            <h2 id={titleId} className="text-2xl font-extrabold">{title}</h2>
                            {lead && <div id={leadId} className="mt-2 text-[var(--muted-foreground)]">{lead}</div>}
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={busy}
                            aria-label="Close"
                            className="-mr-2 -mt-1 grid h-10 w-10 shrink-0 place-items-center rounded-full text-[var(--muted-foreground)] hover:bg-[var(--secondary)] hover:text-[var(--foreground)] disabled:opacity-50"
                        >
                            <X className="h-5 w-5" />
                        </button>
                    </div>
                    <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7 sm:py-6', bodyClassName)}>{children}</div>
                    {footer && (
                        <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--border)] px-5 py-4 sm:px-7">{footer}</div>
                    )}
                </div>
            </div>
        </Portal>
    );
}

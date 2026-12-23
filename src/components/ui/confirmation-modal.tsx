'use client';

import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';

interface ConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm?: () => void;
  title: string;
  description: React.ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: 'default' | 'destructive';
  loading?: boolean;
  showConfirm?: boolean;
  showCancel?: boolean;
  /** Gate the confirm button (e.g. behind a typed confirmation). Default false. */
  confirmDisabled?: boolean;
  /** Wider for dialogs that hold a list, a chart or a form. */
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export function ConfirmationModal({
  isOpen,
  onClose,
  onConfirm = () => {},
  title,
  description,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'default',
  loading = false,
  showConfirm = true,
  showCancel = true,
  confirmDisabled = false,
  size,
}: ConfirmationModalProps) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      size={size}
      busy={loading}
      footer={(showConfirm || showCancel) && (
        <>
          {showCancel && (
            <Button variant="secondary" onClick={onClose} disabled={loading}>{cancelText}</Button>
          )}
          {showConfirm && (
            <Button
              variant={variant === 'destructive' ? 'destructive' : 'primary'}
              onClick={onConfirm}
              loading={loading}
              disabled={confirmDisabled}
            >
              {confirmText}
            </Button>
          )}
        </>
      )}
    >
      <div className="leading-relaxed text-[var(--muted-foreground)]">{description}</div>
    </Modal>
  );
}

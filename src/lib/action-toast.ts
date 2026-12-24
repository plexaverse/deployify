import { toast } from 'sonner';
import {
    describeActionResult,
    GITHUB_SIGN_IN_NEEDED,
    type ActionResult,
    type ActionToastCopy,
} from '@/lib/action-feedback';

/**
 * Resolve an existing `toast.loading(...)` id with the truth about an ActionResult.
 * Kept out of src/lib/action-feedback.ts so that module stays importable by node --test.
 */
export function toastActionResult(
    toastId: string | number,
    result: ActionResult,
    copy: ActionToastCopy
): void {
    const feedback = describeActionResult(result, copy);
    switch (feedback.kind) {
        case 'error':
            toast.error(feedback.text, {
                id: toastId,
                ...(result.code === GITHUB_SIGN_IN_NEEDED ? {
                    duration: 20_000,
                    action: {
                        label: 'Sign in again',
                        onClick: () => window.location.assign(`/api/auth/github?next=${encodeURIComponent(window.location.pathname)}`),
                    },
                } : {}),
            });
            return;
        case 'warning':
            toast.warning(feedback.text, { id: toastId });
            return;
        default:
            toast.success(feedback.text, { id: toastId });
    }
}

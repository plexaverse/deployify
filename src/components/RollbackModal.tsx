'use client';

import { useState } from 'react';
import { KeyRow } from '@/components/kit';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { commitTitle, dateTime, shortSha } from '@/lib/deployment-view';
import type { Deployment } from '@/types';

interface RollbackModalProps {
    deployment: Deployment;
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void | Promise<void>;
}

export function RollbackModal({ deployment, isOpen, onClose, onConfirm }: RollbackModalProps) {
    const [busy, setBusy] = useState(false);

    const confirm = async () => {
        setBusy(true);
        await onConfirm();
        setBusy(false);
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            busy={busy}
            title="Roll back to this version?"
            lead="Visitors move to it straight away. There is no new build, and you can switch back the same way."
            footer={
                <>
                    <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
                    <Button onClick={confirm} loading={busy}>Roll back</Button>
                </>
            }
        >
            <div className="grid gap-3 rounded-[20px] border border-[var(--border)] bg-[var(--card)] p-5">
                <p className="line-clamp-3 font-semibold">{commitTitle(deployment)}</p>
                <KeyRow name="Commit"><span className="font-mono">{shortSha(deployment)}</span></KeyRow>
                <KeyRow name="Author">{deployment.gitCommitAuthor}</KeyRow>
                <KeyRow name="Deployed">{dateTime(deployment.createdAt)}</KeyRow>
            </div>
        </Modal>
    );
}

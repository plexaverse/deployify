'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { useStore } from '@/store';

interface CreateTeamModalProps {
    isOpen: boolean;
    onClose: () => void;
}

export function CreateTeamModal({ isOpen, onClose }: CreateTeamModalProps) {
    const { createTeam, setActiveTeam } = useStore();
    const [name, setName] = useState('');
    const [slug, setSlug] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!name || !slug) return;

        setIsSubmitting(true);
        try {
            const team = await createTeam(name, slug);
            if (team) {
                toast.success('Team created');
                setActiveTeam(team);
                onClose();
            } else {
                toast.error('Could not create the team');
            }
        } catch (error) {
            console.error(error);
            toast.error('Could not create the team');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const newName = e.target.value;
        setName(newName);
        // Auto-generate slug from name if slug is empty or matches previous auto-generated slug
        if (!slug || slug === name.toLowerCase().replace(/[^a-z0-9-]/g, '-')) {
            setSlug(newName.toLowerCase().replace(/[^a-z0-9-]/g, '-'));
        }
    };

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            busy={isSubmitting}
            title="New team"
            lead="Projects in a team are shared with everyone you invite to it."
            footer={
                <>
                    <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>Cancel</Button>
                    <Button type="submit" form="create-team" loading={isSubmitting} disabled={!name || !slug}>Create team</Button>
                </>
            }
        >
            <form id="create-team" onSubmit={handleSubmit} className="grid gap-5">
                <div className="grid gap-2">
                    <Label htmlFor="team-name">Name</Label>
                    <Input id="team-name" data-autofocus type="text" value={name} onChange={handleNameChange} placeholder="Acme" required />
                </div>
                <div className="grid gap-2">
                    <Label htmlFor="team-slug">Short name</Label>
                    <Input
                        id="team-slug"
                        type="text"
                        value={slug}
                        onChange={(e) => setSlug(e.target.value)}
                        placeholder="acme"
                        className="font-mono"
                        required
                        pattern="[a-z0-9\-]+"
                        title="Small letters, numbers and hyphens only"
                    />
                    <p className="text-sm text-[var(--muted-foreground)]">Used in links. Small letters, numbers and hyphens.</p>
                </div>
            </form>
        </Modal>
    );
}

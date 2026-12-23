'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { EmptyState } from '@/components/EmptyState';
import { PageBody } from '@/components/kit';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useStore } from '@/store';
import type { Project } from '@/types';

/**
 * Loads the project in the address bar. Null until that exact project has arrived, so a page never
 * shows the project that was open before under the new project's address.
 */
export function useProject(): Project | null {
    const { id } = useParams<{ id: string }>();
    const { currentProject, fetchProjectDetails } = useStore();

    useEffect(() => {
        if (id) fetchProjectDetails(id);
    }, [id, fetchProjectDetails]);

    return currentProject?.id === id ? currentProject : null;
}

/** What a project page shows until useProject has something to give. */
export function ProjectPending() {
    const { id } = useParams<{ id: string }>();
    const { projectLoadError, isLoadingProject, fetchProjectDetails } = useStore();

    if (projectLoadError && !isLoadingProject) {
        return (
            <PageBody>
                <EmptyState
                    title="This project did not load"
                    description={projectLoadError}
                    action={
                        <div className="flex flex-wrap justify-center gap-3">
                            <Button onClick={() => fetchProjectDetails(id)}>Try again</Button>
                            <Link href="/dashboard" className={buttonVariants({ variant: 'secondary' })}>All projects</Link>
                        </div>
                    }
                />
            </PageBody>
        );
    }

    return (
        <PageBody>
            <div role="status" aria-label="Loading the project" className="grid gap-8">
                <Skeleton className="h-16 w-72 max-w-full rounded-2xl lg:ml-[240px]" />
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <Skeleton className="h-80 rounded-3xl" />
                    <Skeleton className="h-80 rounded-3xl" />
                </div>
            </div>
        </PageBody>
    );
}

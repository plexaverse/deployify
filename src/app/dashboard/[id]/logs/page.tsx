'use client';

import { LogViewer } from '@/components/LogViewer';
import { PageBody, PageHead } from '@/components/kit';
import { ProjectPending, useProject } from '@/components/ProjectState';

export default function LogsPage() {
    const project = useProject();
    if (!project) return <ProjectPending />;

    return (
        <PageBody>
            <PageHead label={project.name} title="Logs." lead="What your app prints while it runs, as it happens." />
            <LogViewer projectId={project.id} key={project.id} />
        </PageBody>
    );
}

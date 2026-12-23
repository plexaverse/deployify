'use client';

import { DataLab } from '@/components/DataLab';
import { PageBody, PageHead } from '@/components/kit';
import { ProjectPending, useProject } from '@/components/ProjectState';
import { StorageSection } from '@/components/StorageSection';
import { useStore } from '@/store';

export default function ProjectStoragePage() {
    const project = useProject();
    const { fetchProjectDetails } = useStore();
    if (!project) return <ProjectPending />;

    return (
        <PageBody>
            <PageHead label={project.name} title="Databases." lead="The databases and files this app uses. Each pull request can get its own branch of them." />
            <StorageSection projectId={project.id} projectRegion={project.region} onUpdate={() => fetchProjectDetails(project.id)} />
            {!!project.storageConfigs?.length && <DataLab projectId={project.id} connectors={project.storageConfigs} />}
        </PageBody>
    );
}

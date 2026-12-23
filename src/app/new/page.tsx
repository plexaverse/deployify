import { NewProject } from '@/components/new-project/NewProject';

interface NewProjectPageProps {
    searchParams: Promise<{ repo?: string | string[] }>;
}

export default async function NewProjectPage({ searchParams }: NewProjectPageProps) {
    const { repo } = await searchParams;
    return <NewProject repoName={(Array.isArray(repo) ? repo[0] : repo) || null} />;
}

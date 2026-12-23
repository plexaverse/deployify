import { redirect } from 'next/navigation';

interface OldImportPageProps {
    searchParams: Promise<{ repo?: string | string[] }>;
}

/** Old address of the setup step. */
export default async function OldImportPage({ searchParams }: OldImportPageProps) {
    const { repo } = await searchParams;
    const name = Array.isArray(repo) ? repo[0] : repo;
    redirect(name ? `/new?repo=${encodeURIComponent(name)}` : '/new');
}

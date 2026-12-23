'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PageBody, PageHead } from '@/components/kit';
import { FirstDeploy } from '@/components/new-project/FirstDeploy';
import { ProjectSetup } from '@/components/new-project/ProjectSetup';
import { RepoPicker } from '@/components/new-project/RepoPicker';
import { Steps } from '@/components/new-project/Steps';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { Deployment, GitHubRepo, Project } from '@/types';

/** The chosen repository is in the address (`/new?repo=owner/name`), so the Back button and a shared link both work. */
export function NewProject({ repoName }: { repoName: string | null }) {
    const router = useRouter();
    const [repos, setRepos] = useState<GitHubRepo[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [started, setStarted] = useState<{ project: Project; deployment: Deployment } | null>(null);
    const [done, setDone] = useState(false);

    useEffect(() => {
        let current = true;
        fetch('/api/repos')
            .then(async (response) => {
                const data = await response.json();
                if (!response.ok || data.error) throw new Error(data.error || 'Repositories did not load');
                if (current) { setRepos(data.repos || []); setFailed(false); }
            })
            .catch((error) => { console.error(error); if (current) setFailed(true); });
        return () => { current = false; };
    }, [attempt]);

    const finished = useCallback((ok: boolean) => setDone(ok), []);

    const listed = repoName ? repos?.find((repo) => repo.full_name === repoName) : undefined;
    // GitHub only lists the 100 newest repositories. An older one still works with its name alone.
    const repo = listed || (repoName && (repos || failed) ? ({ name: repoName.split('/')[1] || repoName, full_name: repoName, default_branch: '' } as GitHubRepo) : null);

    if (started) {
        return (
            <PageBody>
                <PageHead label={started.project.name} title="Deploy." lead="The first build takes a few minutes." />
                <Steps current={3} done={done} />
                <FirstDeploy project={started.project} first={started.deployment} onFinished={finished} />
            </PageBody>
        );
    }

    if (repoName) {
        return (
            <PageBody>
                <PageHead
                    label={repoName.split('/')[1] || repoName}
                    title="Set it up."
                    lead="The defaults fit most projects. Change only what looks wrong."
                    actions={<Button variant="secondary" onClick={() => router.push('/new')}>Pick another repository</Button>}
                />
                <Steps current={2} />
                {repo ? (
                    <ProjectSetup key={repo.full_name} repo={repo} onDeploy={(project, deployment) => setStarted({ project, deployment })} />
                ) : (
                    <div role="status" aria-label="Loading the repository" className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                        <Skeleton className="h-96 rounded-3xl" />
                        <Skeleton className="h-72 rounded-3xl" />
                    </div>
                )}
            </PageBody>
        );
    }

    return (
        <PageBody>
            <PageHead label="New project" title="Choose a repository." lead="These are the repositories your GitHub account can open." />
            <Steps current={1} />
            <RepoPicker
                repos={repos}
                failed={failed}
                onRetry={() => { setFailed(false); setRepos(null); setAttempt(attempt + 1); }}
                onPick={(picked) => router.push(`/new?repo=${encodeURIComponent(picked.full_name)}`)}
            />
        </PageBody>
    );
}

import Link from 'next/link';
import { Panel } from '@/components/kit';
import { StatusBadge } from '@/components/StatusBadge';
import { ago, commitTitle, hostOf } from '@/lib/deployment-view';
import type { Project } from '@/types';

export function ProjectCard({ project }: { project: Project }) {
    const latest = project.latestDeployment;

    return (
        <Panel as="article" className="flex min-h-[200px] flex-col transition-colors hover:border-[var(--border-hover)]">
            <div className="flex items-start justify-between gap-4">
                <h3 className="min-w-0 truncate font-mono text-xl font-semibold tracking-tight">
                    {/* The link covers the card, so the whole card can be clicked. */}
                    <Link href={`/dashboard/${project.id}`} className="after:absolute after:inset-0 after:rounded-[inherit]">{project.name}</Link>
                </h3>
                <StatusBadge status={latest?.status || 'none'} className="shrink-0" />
            </div>
            <p className="mt-1 truncate text-[0.9375rem] text-[var(--muted-foreground)]">
                {project.customDomain || hostOf(project.productionUrl) || project.repoFullName}
            </p>
            <div className="mt-auto border-t border-[var(--border)] pt-4">
                <p className="truncate font-semibold">{latest ? commitTitle(latest) : 'No deploys yet'}</p>
                <p className="mt-0.5 truncate text-sm text-[var(--muted-foreground)]">
                    {latest ? `${latest.gitBranch} · ${ago(latest.createdAt)}` : `Push to ${project.defaultBranch} to deploy`}
                </p>
            </div>
        </Panel>
    );
}

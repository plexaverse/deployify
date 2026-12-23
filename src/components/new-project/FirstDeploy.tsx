'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BuildLogViewer } from '@/components/BuildLogViewer';
import { KeyRow, Panel, PanelTitle, Status } from '@/components/kit';
import { Button, buttonVariants } from '@/components/ui/button';
import { commitTitle, deploymentStatus, hostOf, isRunning, shortSha } from '@/lib/deployment-view';
import type { Deployment, Project } from '@/types';

export function FirstDeploy({ project, first, onFinished }: { project: Project; first: Deployment; onFinished: (ok: boolean) => void }) {
    const [deployment, setDeployment] = useState(first);
    const [logs, setLogs] = useState<string | null>(null);
    const [url, setUrl] = useState(project.productionUrl || '');
    const [retrying, setRetrying] = useState(false);
    const [retryError, setRetryError] = useState('');
    const running = isRunning(deployment);
    const ready = deployment.status === 'ready';

    useEffect(() => {
        let current = true;
        let timer: ReturnType<typeof setTimeout>;

        const read = async () => {
            const base = `/api/projects/${project.id}/deployments`;
            try {
                // The list also brings the status up to date with Cloud Build; there is no address for one deploy.
                const [listRes, logsRes] = await Promise.all([fetch(`${base}?limit=10`), fetch(`${base}/${deployment.id}/logs`)]);
                const list: Deployment[] = listRes.ok ? (await listRes.json()).deployments || [] : [];
                const next = list.find((item) => item.id === deployment.id);
                const text = logsRes.ok ? (await logsRes.json()).logs : null;
                if (!current) return;
                if (text) setLogs(text);
                if (next) setDeployment(next);
            } catch (error) {
                console.error('Could not read the deploy:', error);
            }
            if (current && running) timer = setTimeout(read, 3000);
        };

        read();
        return () => { current = false; clearTimeout(timer); };
    }, [project.id, deployment.id, running]);

    // The address is only written to the project when the first deploy is done.
    useEffect(() => {
        if (running) return;
        onFinished(ready);
        if (!ready) return;
        fetch(`/api/projects/${project.id}`)
            .then((response) => (response.ok ? response.json() : null))
            .then((data) => { if (data?.project?.productionUrl) setUrl(data.project.productionUrl); })
            .catch((error) => console.error('Could not read the project:', error));
    }, [running, ready, project.id, onFinished]);

    const retry = async () => {
        setRetrying(true);
        setRetryError('');
        try {
            const response = await fetch(`/api/projects/${project.id}/deploy`, { method: 'POST' });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'The deploy could not be started');
            setLogs(null);
            setDeployment(data.deployment);
        } catch (error) {
            setRetryError(error instanceof Error ? error.message : 'The deploy could not be started');
        } finally {
            setRetrying(false);
        }
    };

    const state = deploymentStatus(deployment.status);
    const address = url || deployment.url || '';

    return (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <Panel className="flex h-[620px] max-h-[75vh] flex-col gap-5">
                <PanelTitle sub="New lines show up by themselves.">Build log</PanelTitle>
                <BuildLogViewer logs={logs} status={deployment.status} loading={!logs && running} error={null} />
            </Panel>

            <Panel tone="night" className="pb-24">
                <Status tone={state.tone} pulse={state.pulse}>{state.label}</Status>
                <h2 className="mt-4 text-3xl font-extrabold leading-tight tracking-[-0.04em]">
                    {ready ? 'Your app is live.' : running ? 'On its way.' : 'It did not go live.'}
                </h2>
                <p className="mt-3 break-words text-[var(--muted-foreground)]">
                    {ready
                        ? 'From now on, every push goes live by itself.'
                        : running
                            ? 'You can leave this page. The deploy keeps going.'
                            : deployment.errorMessage || 'The last lines of the log usually say why.'}
                </p>
                <div className="mt-6 grid gap-3.5">
                    <KeyRow name="Project">{project.name}</KeyRow>
                    <KeyRow name="Branch">{deployment.gitBranch}</KeyRow>
                    <KeyRow name="Commit"><span title={commitTitle(deployment)}>{shortSha(deployment)}</span></KeyRow>
                    {ready && address && <KeyRow name="Link">{hostOf(address)}</KeyRow>}
                </div>
                {retryError && <p role="alert" className="mt-5 text-[var(--error)]">{retryError}</p>}
                <div className="mt-7 grid gap-3">
                    {ready && address && <a href={address} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: 'lg' })}>Open the app</a>}
                    {!running && !ready && <Button size="lg" onClick={retry} loading={retrying}>Deploy again</Button>}
                    <Link href={`/dashboard/${project.id}`} className={buttonVariants({ variant: 'secondary', size: 'lg' })}>Go to the project</Link>
                </div>
            </Panel>
        </div>
    );
}

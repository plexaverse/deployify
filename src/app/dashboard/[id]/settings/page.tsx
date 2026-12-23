'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BranchDeploymentsSettings } from '@/components/BranchDeploymentsSettings';
import { CronsSection } from '@/components/CronsSection';
import { DomainsSection } from '@/components/DomainsSection';
import { EnvVariablesSection } from '@/components/EnvVariablesSection';
import { PageBody, PageHead, Panel, PanelTitle } from '@/components/kit';
import { ProjectPending, useProject } from '@/components/ProjectState';
import { RegionSettings } from '@/components/RegionSettings';
import { ResourceSettings } from '@/components/ResourceSettings';
import { SettingsToggle } from '@/components/SettingsToggle';
import { Button } from '@/components/ui/button';
import { ConfirmationModal } from '@/components/ui/confirmation-modal';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { useStore } from '@/store';

const FRAMEWORKS = [
    ['nextjs', 'Next.js'], ['vite', 'Vite'], ['astro', 'Astro'], ['remix', 'Remix'],
    ['nuxt', 'Nuxt'], ['sveltekit', 'SvelteKit'], ['bun', 'Bun'], ['docker', 'Docker'],
];

export default function ProjectSettingsPage() {
    const project = useProject();
    const router = useRouter();
    const {
        buildCommand, installCommand, rootDirectory, outputDirectory, framework, buildTimeout, webhookUrl,
        emailNotifications, autoDeployPrs, cloudArmorEnabled,
        isSavingProjectSettings, isSavingWebhook, isSavingSecurity,
        setProjectSettingsField, fetchProjectDetails, saveProjectSettings, saveNotificationSettings, saveSecuritySettings, deleteProject,
    } = useStore();
    const [askDelete, setAskDelete] = useState(false);
    const [typedName, setTypedName] = useState('');
    const [isDeleting, setIsDeleting] = useState(false);

    if (!project) return <ProjectPending />;

    const refresh = () => fetchProjectDetails(project.id);

    const handleDelete = async () => {
        setIsDeleting(true);
        const success = await deleteProject(project.id);
        setIsDeleting(false);
        if (success) router.push('/dashboard');
    };

    const field = (id: string, label: string, name: string, value: string, placeholder: string, help: string, extra?: React.InputHTMLAttributes<HTMLInputElement>) => (
        <div className="grid content-start gap-2">
            <Label htmlFor={id}>{label}</Label>
            <Input id={id} type="text" value={value} placeholder={placeholder} onChange={(e) => setProjectSettingsField(name, e.target.value)} className="font-mono" {...extra} />
            <p className="text-sm text-[var(--muted-foreground)]">{help}</p>
        </div>
    );

    return (
        <PageBody>
            <PageHead label={project.name} title="Settings." lead="How this project is built, where it runs and who can reach it." />

            <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
                <div className="grid min-w-0 gap-5">
                    <Panel id="build">
                        <PanelTitle sub="Leave a field empty to use the default for the framework.">Build</PanelTitle>
                        <form className="mt-6 grid gap-6" onSubmit={(e) => { e.preventDefault(); saveProjectSettings(project.id); }}>
                            <div className="grid gap-6 sm:grid-cols-2">
                                <div className="grid content-start gap-2">
                                    <Label htmlFor="framework">Framework</Label>
                                    <NativeSelect id="framework" value={framework} onChange={(e) => setProjectSettingsField('framework', e.target.value)}>
                                        {FRAMEWORKS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                    </NativeSelect>
                                    <p className="text-sm text-[var(--muted-foreground)]">Docker uses the Dockerfile in your repo.</p>
                                </div>
                                {field('root-directory', 'Root folder', 'rootDirectory', rootDirectory, './', 'Where the app is, if the repo holds more than one.')}
                                {field('install-command', 'Install command', 'installCommand', installCommand, 'npm install', 'Runs first.')}
                                {field('build-command', 'Build command', 'buildCommand', buildCommand, 'npm run build', 'Runs after the install.')}
                                {field('output-directory', 'Output folder', 'outputDirectory', outputDirectory, '.next', 'Where the build puts the finished app.')}
                                {field('build-timeout', 'Time limit, in seconds', 'buildTimeout', buildTimeout, '1800', 'A build stops after this. The most is 3600.', { type: 'number', min: 1, max: 3600 })}
                            </div>
                            <div className="border-t border-[var(--border)] pt-6">
                                <SettingsToggle
                                    id="auto-deploy-prs"
                                    title="Previews for pull requests"
                                    description="Every pull request gets its own link. Turn this off to save build minutes."
                                    checked={autoDeployPrs}
                                    onCheckedChange={(checked) => setProjectSettingsField('autoDeployPrs', checked)}
                                />
                            </div>
                            <div className="flex justify-end">
                                <Button type="submit" loading={isSavingProjectSettings}>Save build settings</Button>
                            </div>
                        </form>
                    </Panel>

                    <EnvVariablesSection projectId={project.id} onUpdate={refresh} />
                    <DomainsSection projectId={project.id} productionUrl={project.productionUrl} onUpdate={refresh} />
                    <CronsSection projectId={project.id} onUpdate={refresh} />
                </div>

                <div className="grid min-w-0 gap-5 md:grid-cols-2 xl:grid-cols-1">
                    <RegionSettings projectId={project.id} onUpdate={refresh} />
                    <ResourceSettings projectId={project.id} onUpdate={refresh} />
                    <BranchDeploymentsSettings projectId={project.id} onUpdate={refresh} />

                    <Panel id="alerts">
                        <PanelTitle>Alerts</PanelTitle>
                        <form className="mt-6 grid gap-5" onSubmit={(e) => { e.preventDefault(); saveNotificationSettings(project.id); }}>
                            <SettingsToggle
                                id="email-notifications"
                                title="Email"
                                description="When a deploy goes live or fails."
                                checked={emailNotifications}
                                onCheckedChange={(checked) => setProjectSettingsField('emailNotifications', checked)}
                            />
                            <div className="grid gap-2">
                                <Label htmlFor="webhook-url">Webhook</Label>
                                <Input id="webhook-url" type="url" value={webhookUrl} onChange={(e) => setProjectSettingsField('webhookUrl', e.target.value)} placeholder="https://" />
                                <p className="text-sm text-[var(--muted-foreground)]">Called when a build fails. Works with Slack and Discord.</p>
                            </div>
                            <Button type="submit" variant="secondary" loading={isSavingWebhook}>Save alerts</Button>
                        </form>
                    </Panel>

                    <Panel id="protection">
                        <PanelTitle>Protection</PanelTitle>
                        <div className="mt-6 grid gap-5">
                            <SettingsToggle
                                id="cloud-armor"
                                title="Firewall"
                                description="Google Cloud Armor blocks common attacks before they reach the app."
                                checked={cloudArmorEnabled}
                                onCheckedChange={(checked) => setProjectSettingsField('cloudArmorEnabled', checked)}
                            />
                            <Button variant="secondary" onClick={() => saveSecuritySettings(project.id)} loading={isSavingSecurity}>Save protection</Button>
                        </div>
                    </Panel>

                    <Panel id="delete" tone="danger">
                        <PanelTitle>Delete project</PanelTitle>
                        <p className="mt-4 text-[var(--muted-foreground)]">Removes the project with its deploys, domains and variables. Your GitHub repo stays.</p>
                        <Button variant="secondary" className="mt-6 w-full text-[var(--error)]" onClick={() => { setTypedName(''); setAskDelete(true); }}>Delete this project</Button>
                    </Panel>
                </div>
            </div>

            <ConfirmationModal
                isOpen={askDelete}
                onClose={() => setAskDelete(false)}
                onConfirm={handleDelete}
                title={`Delete ${project.name}?`}
                description={
                    <div className="grid gap-4">
                        <p>The app goes offline, and its deploys, domains and variables are deleted. This cannot be undone.</p>
                        <label className="grid gap-2">
                            <span>Type <strong className="font-mono text-[var(--foreground)]">{project.name}</strong> to confirm.</span>
                            <Input data-autofocus value={typedName} onChange={(e) => setTypedName(e.target.value)} autoComplete="off" spellCheck={false} />
                        </label>
                    </div>
                }
                confirmText="Delete project"
                variant="destructive"
                loading={isDeleting}
                confirmDisabled={typedName.trim() !== project.name}
            />
        </PageBody>
    );
}

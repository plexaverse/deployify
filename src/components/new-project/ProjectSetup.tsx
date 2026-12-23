'use client';

import { useRef, useState } from 'react';
import { GitBranch, Rocket, Terminal, Trash2 } from 'lucide-react';
import { KeyRow, Panel, PanelTitle } from '@/components/kit';
import { SettingsToggle } from '@/components/SettingsToggle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { MAX_ENV_DESCRIPTION_LENGTH } from '@/lib/env-variables';
import { cityOf, REGIONS } from '@/lib/regions';
import { storageTypeName } from '@/lib/storage-types';
import type { Deployment, EnvVariableTarget, GitHubRepo, Project, StorageType } from '@/types';

type Scope = 'both' | 'production' | 'preview';
interface NewVariable { key: string; value: string; target: EnvVariableTarget; isSecret: boolean; environment: Scope; description: string }
interface NewDatabase { name: string; type: StorageType; connectionString: string; envKey: string; environment: Scope }

const FRAMEWORKS: Record<string, { name: string; build: string; install: string; output: string }> = {
    auto: { name: 'Find it in my code', build: 'npm run build', install: 'npm install', output: 'Depends on the framework' },
    nextjs: { name: 'Next.js', build: 'npm run build', install: 'npm install', output: '.next' },
    vite: { name: 'Vite', build: 'npm run build', install: 'npm install', output: 'dist' },
    astro: { name: 'Astro', build: 'npm run build', install: 'npm install', output: 'dist' },
    remix: { name: 'Remix', build: 'npm run build', install: 'npm install', output: 'build' },
    nuxt: { name: 'Nuxt', build: 'npm run build', install: 'npm install', output: '.output' },
    sveltekit: { name: 'SvelteKit', build: 'npm run build', install: 'npm install', output: 'build' },
    bun: { name: 'Bun', build: 'bun run build', install: 'bun install', output: 'dist' },
    docker: { name: 'Docker', build: 'From your Dockerfile', install: 'From your Dockerfile', output: 'From your Dockerfile' },
};
const DATABASES: StorageType[] = ['cloud-sql-postgres', 'cloud-sql-mysql', 'firestore', 'memorystore-redis', 'supabase', 'mongodb-atlas', 'planetscale', 'generic'];
const KEY_FOR: Partial<Record<StorageType, string>> = { 'memorystore-redis': 'REDIS_URL', 'mongodb-atlas': 'MONGODB_URI' };
const TARGETS: Record<EnvVariableTarget, string> = { both: 'While building and running', build: 'Only while building', runtime: 'Only while running' };
const SCOPES: Record<Scope, string> = { both: 'Production and previews', production: 'Production', preview: 'Previews' };

const NO_VARIABLE: NewVariable = { key: '', value: '', target: 'both', isSecret: false, environment: 'both', description: '' };
const NO_DATABASE: NewDatabase = { name: '', type: 'cloud-sql-postgres', connectionString: '', envKey: 'DATABASE_URL', environment: 'both' };
const asKey = (value: string) => value.toUpperCase().replace(/[^A-Z0-9_]/g, '_');

export function ProjectSetup({ repo, onDeploy }: { repo: GitHubRepo; onDeploy: (project: Project, deployment: Deployment) => void }) {
    const [name, setName] = useState(repo.name);
    const [framework, setFramework] = useState('auto');
    const [rootDirectory, setRootDirectory] = useState('');
    const [region, setRegion] = useState('');
    const [installCommand, setInstallCommand] = useState('');
    const [buildCommand, setBuildCommand] = useState('');
    const [outputDirectory, setOutputDirectory] = useState('');
    const [variables, setVariables] = useState<NewVariable[]>([]);
    const [variable, setVariable] = useState(NO_VARIABLE);
    const [databases, setDatabases] = useState<NewDatabase[]>([]);
    const [database, setDatabase] = useState(NO_DATABASE);
    const [variableError, setVariableError] = useState('');
    const [databaseError, setDatabaseError] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    // Set once the project exists, so that a failed deploy can be tried again without creating it twice.
    const created = useRef<Project | null>(null);
    const defaults = FRAMEWORKS[framework];

    const addVariable = () => {
        if (!variable.key || !variable.value) return setVariableError('Fill in the name and the value.');
        if (variables.some((item) => item.key === variable.key)) return setVariableError(`${variable.key} is already in the list.`);
        setVariables([...variables, { ...variable, description: variable.description.trim() }]);
        setVariable(NO_VARIABLE);
        setVariableError('');
    };

    const addDatabase = () => {
        if (!database.name.trim() || !database.connectionString.trim() || !database.envKey) return setDatabaseError('Fill in the name, the connection string and the variable name.');
        if (databases.some((item) => item.envKey === database.envKey)) return setDatabaseError(`${database.envKey} is already used by another database.`);
        setDatabases([...databases, { ...database, name: database.name.trim(), connectionString: database.connectionString.trim() }]);
        setDatabase(NO_DATABASE);
        setDatabaseError('');
    };

    const deploy = async () => {
        if (variable.key || variable.value) return setError('You started a variable. Add it or clear it first.');
        if (database.name || database.connectionString) return setError('You started a database. Add it or clear it first.');
        setBusy(true);
        setError('');

        try {
            if (!created.current) {
                const response = await fetch('/api/projects', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        repoFullName: repo.full_name,
                        name: name.trim(),
                        framework,
                        rootDirectory: rootDirectory.trim(),
                        region: region || undefined,
                        installCommand: installCommand || (framework === 'bun' ? defaults.install : undefined),
                        buildCommand: buildCommand || (framework === 'bun' ? defaults.build : undefined),
                        outputDirectory: outputDirectory || undefined,
                        envVariables: variables,
                        storageConfigs: databases,
                    }),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'The project could not be created');
                created.current = data.project as Project;
            }

            const response = await fetch(`/api/projects/${created.current.id}/deploy`, { method: 'POST' });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'The deploy could not be started');
            onDeploy(created.current, data.deployment);
        } catch (err) {
            console.error(err);
            const reason = err instanceof Error ? err.message : 'Something went wrong';
            setError(created.current ? `The project was created, but the deploy did not start: ${reason}` : reason);
            setBusy(false);
        }
    };

    const field = (id: string, label: string, control: React.ReactNode, help?: string) => (
        <div className="grid content-start gap-2">
            <Label htmlFor={id}>{label}</Label>
            {control}
            {help && <p className="text-sm text-[var(--muted-foreground)]">{help}</p>}
        </div>
    );

    return (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="grid min-w-0 gap-5">
                <Panel>
                    <PanelTitle>Project</PanelTitle>
                    <div className="mt-6 grid gap-6 sm:grid-cols-2">
                        {field('name', 'Project name', <Input id="name" value={name} disabled={!!created.current} onChange={(e) => setName(e.target.value)} />)}
                        {field('framework', 'Framework', (
                            <NativeSelect id="framework" value={framework} onChange={(e) => setFramework(e.target.value)}>
                                {Object.entries(FRAMEWORKS).map(([value, item]) => <option key={value} value={value}>{item.name}</option>)}
                            </NativeSelect>
                        ))}
                        {field('root', 'Root folder', <Input id="root" value={rootDirectory} placeholder="./" className="font-mono" onChange={(e) => setRootDirectory(e.target.value)} />, 'Where the app is, if the repo holds more than one.')}
                        {field('region', 'Region', (
                            <NativeSelect id="region" value={region} onChange={(e) => setRegion(e.target.value)}>
                                <option value="">Default region</option>
                                {REGIONS.map((item) => <option key={item.value} value={item.value}>{item.city} ({item.value})</option>)}
                            </NativeSelect>
                        ), 'Pick the one closest to your visitors.')}
                    </div>
                </Panel>

                <Panel>
                    <PanelTitle sub="Leave a field empty to use what it shows.">Build</PanelTitle>
                    <div className="mt-6 grid gap-6 sm:grid-cols-2">
                        {field('install', 'Install command', <Input id="install" value={installCommand} placeholder={defaults.install} className="font-mono" onChange={(e) => setInstallCommand(e.target.value)} />)}
                        {field('build', 'Build command', <Input id="build" value={buildCommand} placeholder={defaults.build} className="font-mono" onChange={(e) => setBuildCommand(e.target.value)} />)}
                        {field('output', 'Output folder', <Input id="output" value={outputDirectory} placeholder={defaults.output} className="font-mono" onChange={(e) => setOutputDirectory(e.target.value)} />)}
                    </div>
                </Panel>

                <Panel>
                    <PanelTitle sub="Optional. You can add or create one later.">Database</PanelTitle>
                    <Added items={databases.map((item) => ({ id: item.envKey, name: item.name, note: `${storageTypeName(item.type)} · ${item.envKey}` }))} onRemove={(id) => setDatabases(databases.filter((item) => item.envKey !== id))} />
                    <form className="mt-6 grid gap-6" autoComplete="off" onSubmit={(e) => { e.preventDefault(); addDatabase(); }}>
                        <div className="grid gap-6 sm:grid-cols-2">
                            {field('db-name', 'Name', <Input id="db-name" value={database.name} placeholder="Main database" onChange={(e) => setDatabase({ ...database, name: e.target.value })} />)}
                            {field('db-type', 'Type', (
                                <NativeSelect id="db-type" value={database.type} onChange={(e) => { const type = e.target.value as StorageType; setDatabase({ ...database, type, envKey: KEY_FOR[type] || 'DATABASE_URL' }); }}>
                                    {DATABASES.map((type) => <option key={type} value={type}>{storageTypeName(type)}</option>)}
                                </NativeSelect>
                            ))}
                            {field('db-url', 'Connection string', <Input id="db-url" type="password" autoComplete="off" value={database.connectionString} placeholder="postgresql://" className="font-mono" onChange={(e) => setDatabase({ ...database, connectionString: e.target.value })} />, 'Kept in Google Secret Manager.')}
                            {field('db-key', 'Your app reads it from', <Input id="db-key" value={database.envKey} className="font-mono" onChange={(e) => setDatabase({ ...database, envKey: asKey(e.target.value) })} />)}
                        </div>
                        <FormFoot error={databaseError} button="Add database" onClear={database.name || database.connectionString ? () => { setDatabase(NO_DATABASE); setDatabaseError(''); } : undefined} />
                    </form>
                </Panel>

                <Panel>
                    <PanelTitle sub="Optional.">Environment variables</PanelTitle>
                    <Added items={variables.map((item) => ({ id: item.key, name: item.key, mono: true, note: [item.isSecret ? 'Secret' : item.value, TARGETS[item.target], SCOPES[item.environment], item.description].filter(Boolean).join(' · ') }))} onRemove={(id) => setVariables(variables.filter((item) => item.key !== id))} />
                    <form className="mt-6 grid gap-6" autoComplete="off" onSubmit={(e) => { e.preventDefault(); addVariable(); }}>
                        <div className="grid gap-6 sm:grid-cols-2">
                            {field('env-key', 'Name', <Input id="env-key" value={variable.key} placeholder="API_KEY" className="font-mono" onChange={(e) => setVariable({ ...variable, key: asKey(e.target.value) })} />)}
                            {field('env-value', 'Value', <Input id="env-value" type={variable.isSecret ? 'password' : 'text'} autoComplete="off" value={variable.value} className="font-mono" onChange={(e) => setVariable({ ...variable, value: e.target.value })} />)}
                            {field('env-target', 'Available', (
                                <NativeSelect id="env-target" value={variable.target} onChange={(e) => setVariable({ ...variable, target: e.target.value as EnvVariableTarget })}>
                                    {Object.entries(TARGETS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                </NativeSelect>
                            ))}
                            {field('env-scope', 'Used in', (
                                <NativeSelect id="env-scope" value={variable.environment} onChange={(e) => setVariable({ ...variable, environment: e.target.value as Scope })}>
                                    {Object.entries(SCOPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                </NativeSelect>
                            ))}
                            <div className="sm:col-span-2">{field('env-note', 'Note, if you want one', <Input id="env-note" value={variable.description} maxLength={MAX_ENV_DESCRIPTION_LENGTH} placeholder="What it is for" onChange={(e) => setVariable({ ...variable, description: e.target.value })} />)}</div>
                        </div>
                        <SettingsToggle id="env-secret" title="Keep it secret" description="Stored encrypted, and hidden in every list." checked={variable.isSecret} onCheckedChange={(isSecret) => setVariable({ ...variable, isSecret })} />
                        <FormFoot error={variableError} button="Add variable" onClear={variable.key || variable.value ? () => { setVariable(NO_VARIABLE); setVariableError(''); } : undefined} />
                    </form>
                </Panel>
            </div>

            <div className="grid min-w-0 gap-5 lg:sticky lg:top-6">
                <Panel tone="night" className="pb-24">
                    <PanelTitle>Ready to deploy</PanelTitle>
                    <div className="mt-6 grid gap-3.5">
                        <KeyRow name="From">{repo.full_name}</KeyRow>
                        <KeyRow name="Branch">{repo.default_branch || 'Default branch'}</KeyRow>
                        <KeyRow name="Runs in">{cityOf(region) || 'Default region'}</KeyRow>
                        <KeyRow name="Databases">{databases.length || 'None'}</KeyRow>
                        <KeyRow name="Variables">{variables.length || 'None'}</KeyRow>
                    </div>
                    {error && <p role="alert" className="mt-5 text-[var(--error)]">{error}</p>}
                    <Button size="lg" className="mt-7 w-full" onClick={deploy} loading={busy} disabled={!name.trim()}>Deploy</Button>
                </Panel>
                <Panel>
                    <PanelTitle>What happens next</PanelTitle>
                    <ul className="mt-5 grid gap-4 text-[var(--muted-foreground)] [&_svg]:mt-0.5 [&_svg]:h-5 [&_svg]:w-5 [&_svg]:shrink-0 [&_svg]:text-[var(--primary)]">
                        <li className="flex gap-3.5"><Terminal aria-hidden="true" />We build your code and show the log as it runs</li>
                        <li className="flex gap-3.5"><Rocket aria-hidden="true" />Your app starts on Cloud Run with its own link</li>
                        <li className="flex gap-3.5"><GitBranch aria-hidden="true" />From then on, every push to {repo.default_branch || 'the main branch'} goes live</li>
                    </ul>
                </Panel>
            </div>
        </div>
    );
}

function Added({ items, onRemove }: { items: { id: string; name: string; note: string; mono?: boolean }[]; onRemove: (id: string) => void }) {
    if (items.length === 0) return null;
    return (
        <ul className="mt-5 divide-y divide-[var(--border)] border-b border-[var(--border)]">
            {items.map((item) => (
                <li key={item.id} className="flex items-center gap-4 py-3">
                    <span className="min-w-0 flex-1">
                        <span className={item.mono ? 'block truncate font-mono font-semibold' : 'block truncate font-semibold'}>{item.name}</span>
                        <span className="block truncate text-sm text-[var(--muted-foreground)]">{item.note}</span>
                    </span>
                    <Button variant="ghost" size="icon" aria-label={`Remove ${item.name}`} title="Remove" className="text-[var(--muted-foreground)] hover:text-[var(--error)]" onClick={() => onRemove(item.id)}><Trash2 className="h-4 w-4" /></Button>
                </li>
            ))}
        </ul>
    );
}

function FormFoot({ error, button, onClear }: { error: string; button: string; onClear?: () => void }) {
    return (
        <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="secondary">{button}</Button>
            {onClear && <Button type="button" variant="ghost" onClick={onClear}>Clear</Button>}
            {error && <p role="alert" className="text-[var(--error)]">{error}</p>}
        </div>
    );
}

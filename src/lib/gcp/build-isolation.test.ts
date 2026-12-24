import { test, describe } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateCloudRunDeployConfig } from './cloudbuild';
import { tenantCommandStep, type BuildStep } from './tenant-step';

const generate = (over: Record<string, unknown> = {}) => (generateCloudRunDeployConfig({
    projectSlug: 'my-app',
    deployifyProjectId: 'proj_1',
    repoFullName: 'owner/repo',
    branch: 'main',
    commitSha: 'abc1234def',
    framework: 'nextjs',
    ...over,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any) as unknown as { steps: BuildStep[] }).steps;

const scripts = (steps: BuildStep[]) => steps.map((s) => s.args.join('\n')).join('\n');
/** What Cloud Build hands to the shell: `$$` has become `$`. */
const unescape = (script: string) => script.replaceAll('$$', '$');
const toEnv = (env: string[] = []) => Object.fromEntries(env.map((e) => {
    const i = e.indexOf('=');
    return [e.slice(0, i), e.slice(i + 1)];
}));

/** Runs a step's script in a real shell with a stand-in `docker` that records its arguments. */
function runWithFakeDocker(step: BuildStep): string[][] {
    const dir = mkdtempSync(join(tmpdir(), 'dfy-step-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'docker'), `#!${process.execPath}
require('fs').appendFileSync(${JSON.stringify(join(dir, 'calls'))}, JSON.stringify(process.argv.slice(2)) + '\\n');
if (process.argv[2] === 'create') console.log('box1');
`);
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\n');
    chmodSync(join(bin, 'docker'), 0o755);
    chmodSync(join(bin, 'sleep'), 0o755);
    execFileSync('bash', ['-c', unescape(step.args[1])], {
        cwd: dir,
        env: { ...toEnv(step.env), PATH: `${bin}:/usr/bin:/bin` } as unknown as NodeJS.ProcessEnv,
    });
    return readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
}

describe('tenant input cannot steer privileged build steps', () => {
    const buildEnvVars = {
        NEXT_PUBLIC_NAME: 'two words',
        QUOTES: `it's "quoted" * \\ back`,
        PEM: '-----BEGIN-----\nline 2\n-----END-----\n',
        BASH_ENV: '/workspace/run.sh',
        LD_PRELOAD: '/workspace/x.so',
        DOCKER_HOST: 'tcp://example.test',
        EMPTY: '',
    };

    test('build variables reach docker unchanged, and never name the step environment', () => {
        const steps = generate({ buildEnvVars }).filter((s) => s.args[1]?.includes('docker build'));
        assert.strictEqual(steps.length, 2);
        for (const step of steps) {
            for (const entry of step.env!) assert.match(entry, /^(DFY_KEYS|V\d+)=/);
            const [args] = runWithFakeDocker(step);
            const passed = args.flatMap((a, i) => (args[i - 1] === '--build-arg' ? [a] : []));
            assert.deepStrictEqual(passed, Object.entries(buildEnvVars).map(([k, v]) => `${k}=${v}`));
            assert.strictEqual(args.at(-1), '.');
        }
    });

    test('a build with no variables still runs', () => {
        const step = generate().find((s) => s.args[1]?.includes('docker build'))!;
        const [args] = runWithFakeDocker(step);
        assert.ok(!args.includes('--build-arg'));
        assert.strictEqual(args.at(-1), '.');
    });

    test('only a real on/off value of DOCKER_BUILDKIT reaches docker itself', () => {
        const env = (value: string) => generate({ buildEnvVars: { DOCKER_BUILDKIT: value } })
            .find((s) => s.args[1]?.includes('docker build'))!.env!;
        assert.ok(env('0').includes('DOCKER_BUILDKIT=0'));
        assert.ok(!env('x; y').some((e) => e.startsWith('DOCKER_BUILDKIT=')));
    });

    test('large runtime variables do not name the step environment either', () => {
        const step = generate({ runtimeEnvVars: { NODE_OPTIONS: '--require /workspace/x.js', BIG: 'x'.repeat(9500) } })
            .find((s) => s.args[1]?.includes('deployify-run-env.json'))!;
        for (const entry of step.env!) assert.match(entry, /^(DFY_KEYS|V\d+)=/);
    });

    test('the config fixer is not written into the repository', () => {
        const fixer = generate().find((s) => s.args[1]?.includes('standalone') && s.entrypoint === 'node')!;
        assert.strictEqual(fixer.args[0], '-e');
        const dir = mkdtempSync(join(tmpdir(), 'dfy-fix-'));
        writeFileSync(join(dir, 'next.config.js'), 'module.exports = {\n  reactStrictMode: true,\n};\n');
        execFileSync(process.execPath, ['-e', unescape(fixer.args[1])], { cwd: dir });
        assert.match(readFileSync(join(dir, 'next.config.js'), 'utf8'), /module\.exports = \{\n {2}output: "standalone",/);
        assert.ok(!existsSync(join(dir, 'fix-next-config.js')));
    });
});

describe('source checkout', () => {
    test('the clone token is removed before anything else runs', () => {
        const clone = generate({ gitToken: 'TOKEN123' })[0];
        const [first, ...rest] = clone.args[1].split(' && ');
        assert.ok(first.includes('TOKEN123'));
        assert.ok(rest[0].startsWith("git remote set-url origin 'https://github.com/owner/repo.git'"));
        assert.ok(!rest.join(' ').includes('TOKEN123'));
    });

    test('refuses a commit or repository name that is not one', () => {
        assert.throws(() => generate({ commitSha: 'abc; id' }), /Invalid commit id/);
        assert.throws(() => generate({ repoFullName: 'owner/repo;id' }), /Invalid repository name/);
    });
});

describe('build cache', () => {
    test('is stored per project, not per slug', () => {
        const text = scripts(generate());
        assert.ok(text.includes('_deployify_cache/proj_1/my-app.tgz'));
        assert.ok(!text.includes('_deployify_cache/my-app.tgz'));
    });

    test('without a project id nothing is restored, but the folder the Dockerfile copies exists', () => {
        const steps = generate({ deployifyProjectId: undefined });
        assert.ok(!scripts(steps).includes('gsutil cp'));
        assert.ok(scripts(steps).includes('mkdir -p /workspace/restore_cache/cache'));
    });

    test('an earlier image is reused only after its owner was checked', () => {
        const text = scripts(generate());
        assert.ok(!/--cache-from '?[^ ]*docker\.pkg\.dev/.test(text));
        assert.ok(text.includes("--label 'deployify.project=proj_1'"));
    });

    // A layer from an earlier image made Docker build the whole app twice in every deploy.
    test('the generated Dockerfile is built without an earlier image, so its second pass reuses the first', () => {
        const builds = generate().filter((s) => s.args[1]?.includes('docker build'));
        assert.strictEqual(builds.length, 2);
        assert.ok(builds[1].args[1].includes('--target builder'));
        assert.deepStrictEqual(builds[0].env, builds[1].env);
        assert.ok(!scripts(generate()).includes('--cache-from'));
        assert.ok(!scripts(generate()).includes('docker pull'));
    });

    test('a Dockerfile of the tenant still reuses the earlier image, once its owner was checked', () => {
        const text = scripts(generate({ framework: 'docker' }));
        assert.ok(text.includes('--cache-from dfy-verified-cache:latest'));
        assert.ok(text.indexOf('docker inspect') < text.indexOf('--cache-from'));
    });
});

describe('tenant database commands', () => {
    const command = `npx prisma migrate deploy && echo "it's done"`;
    const socketUrl = 'postgresql://u:p@/app?host=/cloudsql/plat:asia-south1:db-1';

    test('a migration runs in a container without the build network', () => {
        const step = generate({ migrations: [{ command, connectionString: socketUrl, envKey: 'DATABASE_URL' }] })
            .find((s) => s.id === 'migration-0')!;
        assert.strictEqual(step.name, 'gcr.io/cloud-builders/docker');
        assert.ok(!step.args[1].includes('prisma'), 'the command is data, not part of the script');

        const calls = runWithFakeDocker(step);
        const create = calls.find((c) => c[0] === 'create')!;
        assert.ok(create.includes('DATABASE_URL=' + socketUrl));
        assert.ok(!create.some((a) => a.includes('network') || a.includes('docker.sock')));
        assert.ok(calls.some((c) => c[0] === 'start' && c[1] === '-a' && c[2] === 'box1'));
        // Only our own proxy may use the build account, and it is always cleaned up.
        const onBuildNetwork = calls.filter((c) => c.includes('cloudbuild'));
        assert.deepStrictEqual(onBuildNetwork.map((c) => c.includes('dfy-sql-proxy')), [true]);
        assert.ok(calls.some((c) => c[0] === 'rm' && c.includes('dfy-sql-proxy')));
    });

    test('the platform login is used only for connections that ask for it', () => {
        const step = (connectionString: string) => tenantCommandStep({ command, workDir: '/workspace', envKey: 'DATABASE_URL', connectionString }).args[1];
        assert.ok(!step(socketUrl).includes('--auto-iam-authn'));
        assert.ok(step(socketUrl + '&enable_iam_auth=true').includes('--auto-iam-authn'));
    });

    test('an external database needs no proxy, and MySQL gets its socket parameter', () => {
        const env = (connectionString: string) => toEnv(tenantCommandStep({ command, workDir: '/workspace/api', envKey: 'DATABASE_URL', connectionString }).env);
        const external = tenantCommandStep({ command, workDir: '/workspace', envKey: 'DATABASE_URL', connectionString: 'postgresql://u:p@db.example.test/app' });
        assert.ok(!external.args[1].includes('proxy'));
        assert.strictEqual(env('mysql://u:p@/app?host=/cloudsql/plat:r:db-1').DFY_DATABASE, 'mysql://u:p@/app?socket=/cloudsql/plat:r:db-1');
        assert.strictEqual(env(socketUrl).DFY_DATABASE, socketUrl);
    });

    test('the container script really runs the command in the chosen folder', () => {
        const step = tenantCommandStep({ command: 'printf "%s|%s" "$PWD" "$DATABASE_URL"', workDir: '/workspace', envKey: 'DATABASE_URL', connectionString: 'postgresql://u:p@h/app' });
        const inner = runWithFakeDocker(step).find((c) => c[0] === 'create')!.at(-1)!;
        const dir = mkdtempSync(join(tmpdir(), 'dfy box '));
        const bin = mkdtempSync(join(tmpdir(), 'dfy-bin-'));
        writeFileSync(join(bin, 'npm'), '#!/bin/sh\n');
        chmodSync(join(bin, 'npm'), 0o755);
        const out = execFileSync('sh', ['-c', inner], {
            env: { PATH: `${bin}:/usr/bin:/bin`, DFY_DIR: dir, DFY_COMMAND: toEnv(step.env).DFY_COMMAND, DATABASE_URL: 'x y' } as unknown as NodeJS.ProcessEnv,
        }).toString();
        assert.ok(out.endsWith('|x y') && out.includes('dfy box '), out);
    });

    test('refuses an environment name that could escape the script', () => {
        assert.throws(() => tenantCommandStep({ command, workDir: '/workspace', envKey: 'A"; id; "', connectionString: 'x' }), /Invalid environment variable name/);
    });
});

import { test, describe } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateCloudRunDeployConfig, findOverlongStepArg, CLOUD_BUILD_MAX_ARG } from './cloudbuild';

// A realistic Firebase service-account private key: PEM, multi-line, ~1.7 KB.
const pemBody = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ' + 'A'.repeat(1550);
const PEM = '-----BEGIN PRIVATE KEY-----\n'
    + (pemBody.match(/.{1,64}/g) as string[]).join('\n')
    + '\n-----END PRIVATE KEY-----\n';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const build = (over: Record<string, unknown>): any => generateCloudRunDeployConfig({
    projectSlug: 'my-app',
    deployifyProjectId: 'proj_1',
    repoFullName: 'owner/repo',
    branch: 'master',
    commitSha: 'abc1234',
    envVars: {},
    buildEnvVars: {},
    runtimeEnvVars: {},
    runtimeSecrets: {},
    framework: 'nextjs',
    ...over,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const longest = (cfg: any): number => Math.max(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...cfg.steps.flatMap((s: any) => (s.args || []).map((a: unknown) => String(a).length))
);

describe('Cloud Build per-argument limit', () => {
    // Regression: a single ~1.7 KB build env var used to be inlined as
    // `--build-arg KEY=VALUE` into the docker-build command, and Cloud Build rejected the
    // whole build with "arg 1 too long (max: 10000)" before anything ran.
    test('a large BUILD env var does not inflate any step argument', () => {
        const cfg = build({ buildEnvVars: { FIREBASE_PRIVATE_KEY: PEM } });
        assert.strictEqual(findOverlongStepArg(cfg), null);
        assert.ok(longest(cfg) < 3000, `longest arg was ${longest(cfg)}`);
    });

    test('build-arg values travel in the step environment, not on the command line', () => {
        const cfg = build({ buildEnvVars: { FIREBASE_PRIVATE_KEY: PEM } });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dockerBuild = cfg.steps.find((s: any) =>
            typeof s.args?.[1] === 'string' && s.args[1].includes('docker build'));

        assert.ok(dockerBuild, 'expected a docker build step');
        assert.ok(!dockerBuild.args[1].includes(PEM), 'the value must not be on the command line');
        assert.ok(dockerBuild.args[1].includes("'--build-arg' 'FIREBASE_PRIVATE_KEY'"),
            'expected a valueless --build-arg so Docker reads it from the environment');
        assert.ok((dockerBuild.env || []).includes(`FIREBASE_PRIVATE_KEY=${PEM}`),
            'the value must be in the step env');
    });

    test('small runtime env keeps the inline --update-env-vars flag (merge semantics)', () => {
        const cfg = build({ runtimeEnvVars: { A: '1', B: '2' } });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const deploy = cfg.steps.find((s: any) => s.args?.includes('deploy'));
        assert.ok(deploy.args.includes('--update-env-vars'));
        assert.ok(!deploy.args.includes('--env-vars-file'));
    });

    test('runtime env too large for one argument falls back to --env-vars-file', () => {
        const runtimeEnvVars: Record<string, string> = { PLAIN: 'hello' };
        for (let i = 1; i <= 6; i++) runtimeEnvVars[`FIREBASE_KEY_${i}`] = PEM;

        const cfg = build({ runtimeEnvVars });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const deploy = cfg.steps.find((s: any) => s.args?.includes('deploy'));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const writer = cfg.steps.find((s: any) => s.entrypoint === 'node');

        assert.strictEqual(findOverlongStepArg(cfg), null, 'no argument may exceed the limit');
        assert.ok(deploy.args.includes('--env-vars-file'));
        assert.ok(!deploy.args.includes('--update-env-vars'));
        assert.ok(writer, 'expected a step that writes the env file');
        // Only key NAMES are passed as argv; the values are in the step env.
        assert.deepStrictEqual(writer.args.slice(2).sort(), Object.keys(runtimeEnvVars).sort());
        assert.strictEqual(writer.env.length, Object.keys(runtimeEnvVars).length);
        assert.ok(writer.args.every((a: string) => a.length < 500));

        // Run the writer for real, as the step would, and read back what it wrote.
        // The image must ship the interpreter: cloud-sdk has no python3 on PATH.
        assert.strictEqual(writer.name, 'node:20-alpine');
        const out = join(mkdtempSync(join(tmpdir(), 'envfile-')), 'env.json');
        const script = writer.args[1].replace('/workspace/deployify-run-env.json', out);
        const stepEnv = Object.fromEntries(writer.env.map((e: string) => {
            const i = e.indexOf('=');
            return [e.slice(0, i), e.slice(i + 1)];
        }));
        execFileSync(process.execPath, ['-e', script, ...writer.args.slice(2)], {
            env: { ...process.env, ...stepEnv },
        });
        assert.deepStrictEqual(JSON.parse(readFileSync(out, 'utf8')), runtimeEnvVars);
    });

    test('findOverlongStepArg reports the exact offending argument', () => {
        const bad = { steps: [{ args: ['ok'] }, { args: ['fine', 'x'.repeat(CLOUD_BUILD_MAX_ARG + 1)] }] };
        assert.deepStrictEqual(findOverlongStepArg(bad), {
            step: 1, arg: 1, length: CLOUD_BUILD_MAX_ARG + 1,
        });
        assert.strictEqual(findOverlongStepArg({ steps: [{ args: ['x'.repeat(CLOUD_BUILD_MAX_ARG)] }] }), null);
    });
});

import { config } from '@/lib/config';
import { ensureImageRepositoryExists } from '@/lib/gcp/artifacts';
import { getGcpAccessToken } from '@/lib/gcp/auth';
import { getDockerfile } from '@/lib/dockerfiles';
import { generateServiceName, isValidGcpRegion, sanitizeLabel } from '@/lib/utils';
import { tenantCommandStep, type BuildStep } from '@/lib/gcp/tenant-step';
import { clampInstanceBounds, getCeilingMode, getInstanceCeilings } from '@/lib/gcp/instance-limits';
import type { Deployment } from '@/types';
import { gcpPath } from '@/lib/gcp/path';
import { withBuildAccount } from '@/lib/gcp/tenant-identity';

const CLOUD_BUILD_API = 'https://cloudbuild.googleapis.com/v1';
const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;
const CACHE_BUCKET = `${gcpProjectId}_deployify_cache`;

/** Written on every image we build, and checked before its layers are reused. */
const IMAGE_OWNER_LABEL = 'deployify.project';
/** Local tag given to an earlier image once its owner has been checked. */
const VERIFIED_CACHE_IMAGE = 'dfy-verified-cache:latest';

// C0 controls + DEL. Never legitimately present in a path, a build command or an env var name.
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/**
 * Pick a heredoc delimiter that provably does not occur as a standalone line inside `content`.
 *
 * A bash quoted heredoc (`<< 'X'`) ends at the first line equal to the delimiter, so any
 * user-controlled string that reaches the body (rootDirectory, buildCommand, outputDirectory,
 * build-time env var names/values) could otherwise close it and have the rest of its value
 * executed as bash in the Cloud Build step.
 *
 * Returns the literal 'EOFMARKER' for every input that does not contain it, so the emitted
 * build step is byte-for-byte identical to what we ship today for all real projects.
 */
export function pickHeredocMarker(content: string, base = 'EOFMARKER'): string {
    const lines = new Set(content.split('\n').map(line => line.trim()));
    let marker = base;
    let suffix = 0;
    while (lines.has(marker)) {
        suffix += 1;
        marker = `${base}_${suffix}`;
    }
    return marker;
}

interface BuildSubmissionConfig {
    projectSlug: string;
    repoFullName: string;
    branch: string;
    commitSha: string;
    envVars?: Record<string, string>;  // Deprecated, use build/runtimeEnvVars
    buildEnvVars?: Record<string, string>;  // Env vars for build time (Docker build)
    runtimeEnvVars?: Record<string, string>;  // Env vars for runtime (Cloud Run)
    runtimeSecrets?: Record<string, string>; // Secret Manager refs for runtime (envKey -> secretId:version)
    migrations?: { command: string; connectionString: string; envKey: string }[]; // Automated migration tasks
    cloudSqlInstances?: string[]; // Native Cloud SQL bindings
    needsVpc?: boolean; // VPC Orchestration requirement
    vpcNetwork?: string; // VPC Network name
    vpcSubnet?: string; // VPC Subnet name
    buildCommand?: string;
    installCommand?: string;
    outputDirectory?: string;
    rootDirectory?: string;
    gitToken?: string; // GitHub OAuth token for private repo cloning
    projectRegion?: string | null; // Per-project region, falls back to config.gcp.region if not set
    framework?: string;
    buildTimeout?: number | null;
    healthCheckPath?: string;
    resources?: {
        cpu?: number;
        memory?: string;
        minInstances?: number;
        maxInstances?: number;
    };
    force?: boolean;
    deployifyProjectId?: string; // Stamps the deployify-project-id ownership label on the service
    runtimeServiceAccount?: string; // Account the app runs as; it can already read its secrets
}

/**
 * Generate Cloud Build configuration for a Next.js project
 * Uses connected GitHub repository for private repo support
 */
export function generateCloudRunDeployConfig(buildConfig: BuildSubmissionConfig): object {
    const {
        projectSlug,
        repoFullName,
        branch,
        commitSha,
        envVars = {},  // Legacy support
        buildEnvVars = {},
        runtimeEnvVars = {},
        runtimeSecrets = {},
        migrations = [],
        cloudSqlInstances: explicitCloudSqlInstances = [],
        needsVpc: explicitNeedsVpc = false,
        vpcNetwork = 'default',
        vpcSubnet = 'default',
        gitToken,
        projectRegion,
        framework = 'nextjs',
        buildCommand,
        installCommand,
        outputDirectory,
        rootDirectory,
        buildTimeout,
        healthCheckPath,
        resources,
        force = false,
        deployifyProjectId,
        runtimeServiceAccount,
    } = buildConfig;

    // The region is written into shell commands and image names below. A bad value may already
    // be stored on an old project, so it is checked here as well as when it is saved.
    if (!isValidGcpRegion(projectRegion)) {
        throw new Error('Invalid project region. Choose a region in Project Settings and deploy again.');
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(commitSha)) {
        throw new Error('Invalid commit id');
    }
    if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repoFullName)) {
        throw new Error('Invalid repository name');
    }

    // Ownership label for the shared GCP project. --update-labels merges, so it never
    // clobbers labels a tenant set by hand. ON by default: this label is what
    // checkServiceClaim() and planServiceDeletion() use to tell one tenant's Cloud Run
    // service from another's, so leaving it off leaves the namespace unowned.
    // CLOUD_RUN_OWNERSHIP_LABELS=false restores the previous opt-in behaviour.
    const ownershipLabelArgs = (
        process.env.CLOUD_RUN_OWNERSHIP_LABELS !== 'false' && deployifyProjectId
            ? ['--update-labels', `deployify-project-id=${sanitizeLabel(deployifyProjectId)}`]
            : []
    );

    // Strip control characters / newlines before ANY use. A real directory name can never
    // contain them, so this can only ever neutralise a payload - it cannot break a build that
    // works today. This is what stops rootDirectory from reaching the Dockerfile heredoc body
    // with an embedded newline.
    const rawRootDirectory = typeof rootDirectory === 'string' && !CONTROL_CHARS.test(rootDirectory)
        ? rootDirectory
        : '';
    if (rootDirectory && !rawRootDirectory) {
        console.warn('Rejected rootDirectory containing control characters. Defaulting to root.');
    }

    // Validate rootDirectory to prevent command injection
    let safeRootDirectory = '';
    if (rawRootDirectory && /^[a-zA-Z0-9_\-./]+$/.test(rawRootDirectory) && !rawRootDirectory.includes('..')) {
        safeRootDirectory = rawRootDirectory.replace(/^\/+|\/+$/g, ''); // Trim slashes
    } else if (rawRootDirectory) {
        console.warn(`Invalid rootDirectory provided: "${rawRootDirectory}". Defaulting to root.`);
    }

    // When STRICT_ROOT_DIRECTORY is enabled the Dockerfile uses the same sanitised value as
    // workDir, so the two can never disagree. Default (unset) keeps today's behaviour: the
    // Dockerfile keeps using the raw value, so projects whose rootDirectory falls outside the
    // narrow charset above (e.g. an '@scope' path) keep building exactly as they do now.
    const dockerfileRootDirectory = process.env.STRICT_ROOT_DIRECTORY === 'true'
        ? safeRootDirectory
        : rawRootDirectory;

    // Determine the working directory (defaults to /workspace)
    // Avoid path.join to reduce dependencies, simple slash check is enough
    const workDir = safeRootDirectory ? `/workspace/${safeRootDirectory}` : '/workspace';

    // Use project-specific region if set, otherwise fall back to global config
    const region = projectRegion || config.gcp.region || process.env.GCP_REGION || 'asia-south1';
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;

    const serviceName = generateServiceName(projectSlug);

    // Autoscaler bounds are the only tenant-settable Cloud Run knobs with no upper
    // bound (cpu/memory are allowlisted by the PATCH route). Values already persisted
    // before that gate existed still flow through here, so the ceiling is applied at
    // the point of use rather than by migrating Firestore.
    const instanceBounds = clampInstanceBounds(
        resources?.minInstances !== undefined ? resources.minInstances : config.cloudRun.minInstances,
        resources?.maxInstances !== undefined ? resources.maxInstances : config.cloudRun.maxInstances,
        getCeilingMode(),
        getInstanceCeilings(),
        `service=${serviceName}`
    );

    const imageName = `${region}-docker.pkg.dev/${gcpProjectId}/${config.gcp.artifactRegistry}/${serviceName}:${commitSha.substring(0, 7)}`;
    const latestImageName = `${region}-docker.pkg.dev/${gcpProjectId}/${config.gcp.artifactRegistry}/${serviceName}:latest`;

    // Get repository name from full name (owner/repo -> repo)
    const repoName = repoFullName.split('/')[1] || repoFullName;

    // Merge runtime env vars with legacy envVars
    const allRuntimeEnvVars = { ...envVars, ...runtimeEnvVars };

    // Build env vars as args for Cloud Run
    // Use custom delimiter (^|||^) to handle commas and special chars in values
    // Shared via the /workspace volume between build steps.
    const RUNTIME_ENV_FILE = '/workspace/deployify-run-env.json';

    // JSON is valid YAML, so gcloud accepts this for --env-vars-file. Values are read from
    // the step's own environment, so this script and its args stay a fixed, tiny size however
    // large the values are.
    // The tenant's names travel as DATA (DFY_KEYS) and the values under our own names (V0, V1).
    // Used directly, a variable called NODE_OPTIONS would change how this step itself runs.
    // Node, not Python: the cloud-sdk image has no python3 on PATH (the first build that
    // took this path failed with `exec: "python3": executable file not found`).
    const RUNTIME_ENV_WRITER =
        'const o={};JSON.parse(process.env.DFY_KEYS).forEach((k,i)=>{o[k]=process.env["V"+i]??""});' +
        `require("fs").writeFileSync(${JSON.stringify(RUNTIME_ENV_FILE)},JSON.stringify(o));`;

    const envArgs: string[] = [];
    const envEntries = Object.entries(allRuntimeEnvVars);

    // Cloud Build caps each step arg at 10,000 characters, and this one arg carries EVERY
    // runtime env var, so it grows with their combined size. Stay well under the cap.
    // Stay under CLOUD_BUILD_MAX_ARG with room for the flag and delimiter.
    const ENV_ARG_SAFE_LIMIT = 9000;

    // Set when the inline flag would be too long: the values are then written to a file in
    // /workspace by an earlier step and passed as --env-vars-file instead.
    let runtimeEnvFileStepEnv: string[] | null = null;

    if (envEntries.length > 0) {
        // Format: ^|||^KEY1=VALUE1|||KEY2=VALUE2 (using ||| as separator instead of comma)
        const envVarString = envEntries
            .map(([key, value]) => `${key}=${value}`)
            .join('|||');
        const inlineArg = `^|||^${envVarString}`;

        if (inlineArg.length <= ENV_ARG_SAFE_LIMIT) {
            envArgs.push('--update-env-vars', inlineArg);
        } else {
            // NOTE ON SEMANTICS: --update-env-vars MERGES, --env-vars-file REPLACES the
            // service's full set. Deployify always passes the complete desired set, so the
            // only difference is that a variable set by hand in the GCP console would be
            // dropped. That trade is taken only on this path, which otherwise cannot deploy
            // at all; the common case below keeps merge semantics untouched.
            console.warn(
                `[CloudBuild] Runtime env vars are ${inlineArg.length} chars, over the ` +
                `${ENV_ARG_SAFE_LIMIT} safe limit for a single build-step arg. Passing them ` +
                `via --env-vars-file instead.`
            );
            runtimeEnvFileStepEnv = [
                `DFY_KEYS=${JSON.stringify(envEntries.map(([key]) => key))}`,
                ...envEntries.map(([, value], i) => `V${i}=${value}`),
            ];
            envArgs.push('--env-vars-file', RUNTIME_ENV_FILE);
        }
    }

    // Determine Cloud SQL instances and VPC requirements (Explicit + Detected)
    const cloudSqlInstances = [...explicitCloudSqlInstances];
    let needsVpc = explicitNeedsVpc;

    Object.entries(allRuntimeEnvVars).forEach(([key, value]) => {
        // Look for Cloud SQL Auth Proxy patterns: /cloudsql/project:region:instance
        const match = value.match(/\/cloudsql\/([a-z0-9-]+:[a-z0-9-]+:[a-z0-9-]+)/i);
        if (match && match[1]) {
            cloudSqlInstances.push(match[1]);
        }

        // Look for Memorystore/Redis patterns (Direct VPC Egress needed for internal IPs)
        if (key.includes('REDIS_URL') || value.includes('.redis.cache.google.com') || value.startsWith('redis://')) {
            needsVpc = true;
        }
    });

    // Generate Docker ARGs for build-time env vars
    // Cloud Build caps EACH build-step arg at 10,000 characters. Inlining values here as
    // `--build-arg KEY=VALUE` made the docker-build command grow with the size of the
    // build-time env vars, so one large value - a Firebase service-account private key is
    // ~1.7 KB - pushed the step past the cap and the whole build was rejected with
    // "invalid build: ... arg 1 too long (max: 10000)" before anything ran.
    //
    // Values now travel in the step's `env` instead, under names WE choose (V0, V1, ...), and a
    // small loop turns them back into `--build-arg KEY=VALUE`. The command stays a fixed size
    // no matter how many variables there are or how large they are.
    //
    // The tenant's own names must not be used for the step's environment: the step runs with
    // the build account's credentials, and names such as BASH_ENV, LD_PRELOAD or DOCKER_HOST
    // change what the step itself executes.
    const dockerBuildStepEnv: string[] = [];
    const dockerArgDeclarations: string[] = [];
    const dockerEnvFromArgs: string[] = [];
    const buildEnvEntries = Object.entries(buildEnvVars).filter(([key]) => {
        if (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) return true;
        console.warn(`[CloudBuild] Skipping build variable with an unusable name: ${JSON.stringify(key.slice(0, 80))}`);
        return false;
    });
    if (buildEnvEntries.length > 0) {
        dockerBuildStepEnv.push(`DFY_KEYS=${buildEnvEntries.map(([key]) => key).join(' ')}`);
    }
    // The one name that is meant for Docker itself, limited to its two real values.
    if (buildEnvVars.DOCKER_BUILDKIT === '0' || buildEnvVars.DOCKER_BUILDKIT === '1') {
        dockerBuildStepEnv.push(`DOCKER_BUILDKIT=${buildEnvVars.DOCKER_BUILDKIT}`);
    }
    // `$$` is a literal `$` in a Cloud Build config.
    const dockerBuildCommand = (...options: string[]) =>
        'args=(); i=0; for key in $$DFY_KEYS; do ' +
        'value="V$$i"; args+=(--build-arg "$$key=$${!value}"); i=$$((i+1)); done; ' +
        `docker build ${options.join(' ')} ` + '"$${args[@]}" .';
    buildEnvEntries.forEach(([key, value], i) => {
        dockerBuildStepEnv.push(`V${i}=${value}`);
        dockerArgDeclarations.push(`ARG ${key}`);
        // ENV references the ARG value using $$VAR syntax (escaped for Cloud Build)
        // Cloud Build will convert $$ to a single $, which Docker will then use to reference the ARG
        dockerEnvFromArgs.push(`ENV ${key}=$$${key}`);
    });

    // Generate build-time env vars section for Dockerfile
    let buildEnvSection: string;
    if (dockerArgDeclarations.length > 0) {
        // Use actual newlines for Dockerfile content
        buildEnvSection = '# Build-time environment variables (from Docker --build-arg)\n' +
            dockerArgDeclarations.join('\n') + '\n' +
            dockerEnvFromArgs.join('\n');
    } else {
        buildEnvSection = '# Placeholder DATABASE_URL for Prisma generate during build (not used at runtime)\nENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"';
    }

    const isDockerFramework = framework === 'docker';

    // Determine cache path based on framework
    let cachePath = '.next/cache';
    switch (framework) {
        case 'nuxt':
            cachePath = '.nuxt/cache';
            break;
        case 'astro':
            cachePath = '.astro';
            break;
        case 'vite':
            cachePath = 'node_modules/.vite';
            break;
        case 'sveltekit':
            cachePath = '.svelte-kit';
            break;
        case 'bun':
            cachePath = 'node_modules/.cache';
            break;
        case 'nextjs':
        default:
            cachePath = '.next/cache';
            break;
    }

    const isNextjs = framework === 'nextjs' || !framework;

    // Generate the Dockerfile content
    let dockerfileContent = '';
    if (!isDockerFramework) {
        dockerfileContent = getDockerfile({
            framework,
            buildEnvSection,
            outputDirectory,
            buildCommand,
            installCommand,
            restoreCache: !force,
            rootDirectory: dockerfileRootDirectory,
        });
    }

    // Delimiter that cannot be closed by anything inside dockerfileContent.
    const dockerfileHeredoc = pickHeredocMarker(dockerfileContent);

    // Extract secret names for IAM binding (format: projects/PROJECT_ID/secrets/SECRET_NAME)
    const secretResourceNames = Array.from(new Set(Object.values(runtimeSecrets).map(s => {
        // s might be "projects/PROJECT_ID/secrets/SECRET_NAME/versions/latest"
        const parts = s.split('/');
        if (parts.length >= 4) {
            return parts.slice(0, 4).join('/');
        }
        // If it's just the name, prepend project
        if (!s.startsWith('projects/')) {
            return gcpPath`projects/${gcpProjectId}/secrets/${s}`;
        }
        return s;
    })));

    // The project id is part of the key because the slug alone is not unique: a preview slug
    // (`shop-pr-7`) can equal another project's own slug, and a restored cache is executed by
    // the build tool. Without an id there is no safe key, so the cache is skipped.
    const cacheObject = deployifyProjectId && /^[A-Za-z0-9_-]+$/.test(deployifyProjectId)
        ? `gs://${CACHE_BUCKET}/${deployifyProjectId}/${projectSlug}.tgz`
        : null;

    // Helper to safely escape arguments for bash -c execution (avoiding the 100 max args limit)
    const escapeBashArg = (arg: string) => `'${arg.replace(/'/g, "'\\''")}'`;

    // Define common steps shared between both deployment methods
    const commonSteps: BuildStep[] = [
        // Restore cache from GCS
        // The folder is always created: the generated Dockerfile copies it unless `force` is set.
        // The archive goes to the step's own /tmp, never through a path in the repository.
        ...(!force ? [{
            name: 'gcr.io/cloud-builders/gsutil',
            entrypoint: 'bash',
            args: [
                '-c',
                `rm -rf ${workDir}/restore_cache && mkdir -p ${workDir}/restore_cache/cache` + (cacheObject
                    ? ` && (gsutil cp ${cacheObject} /tmp/cache.tgz && tar -xzf /tmp/cache.tgz -C ${workDir}/restore_cache || echo "No cache found or restore failed")`
                    : ''),
            ],
        }] : []),
        // Create a Dockerfile if it doesn't exist (only if not using custom Dockerfile)
        {
            name: 'gcr.io/cloud-builders/docker',
            entrypoint: 'bash',
            args: [
                '-c',
                isDockerFramework
                    ? 'echo "Using existing Dockerfile..."'
                    : `if [ ! -f ${workDir}/Dockerfile ]; then rm -f ${workDir}/Dockerfile && cat > ${workDir}/Dockerfile << '${dockerfileHeredoc}'
${dockerfileContent}
${dockerfileHeredoc}
fi`,
            ],
        },
        // Check if next.config has output: 'standalone' (only for Next.js/default)
        ...(isNextjs ? [{
            // Passed to node directly. Writing it into the repository first let a repository
            // that already had something at that path run its own code in this step.
            name: 'node:20-alpine',
            entrypoint: 'node',
            dir: workDir,
            args: [
                '-e',
                `const fs = require('fs');
const files = ['next.config.ts', 'next.config.js', 'next.config.mjs'];
for (const f of files) {
  if (fs.existsSync(f)) {
    let content = fs.readFileSync(f, 'utf8');
    if (!content.includes('output: "standalone"') && !content.includes("output: 'standalone'")) {
      // Handle common export patterns
      const patterns = [
        /(const\\s+\\w+(?:\\s*:\\s*[^=]+)?\\s*=\\s*{)/,
        /(export\\s+default\\s*{)/,
        /(module\\.exports\\s*=\\s*{)/,
        /(export\\s+default\\s+defineNextConfig\\s*\\(\\s*{)/,
        /(module\\.exports\\s*=\\s*defineNextConfig\\s*\\(\\s*{)/
      ];
      let replaced = false;
      for (const p of patterns) {
        if (p.test(content)) {
          content = content.replace(p, '$1\\n  output: "standalone",');
          replaced = true;
          break;
        }
      }
      if (replaced) fs.writeFileSync(f, content);
    }
  }
}`,
            ],
        }] : []),
        // Pull the latest image for caching, but only if THIS project built it. Preview and
        // branch images are named after a slug that another project could also produce, and a
        // cached layer runs as part of this build. `--label` on the command line wins over a
        // LABEL in the Dockerfile, so a tenant cannot forge the owner.
        ...(isDockerFramework ? [{
            name: 'gcr.io/cloud-builders/docker',
            entrypoint: 'bash',
            args: [
                '-c',
                `docker pull ${latestImageName} && ` +
                `[ -n ${escapeBashArg(deployifyProjectId || '')} ] && ` +
                `[ "$$(docker inspect -f '{{index .Config.Labels "${IMAGE_OWNER_LABEL}"}}' ${latestImageName})" = ${escapeBashArg(deployifyProjectId || '')} ] && ` +
                `docker tag ${latestImageName} ${VERIFIED_CACHE_IMAGE} || echo "No earlier image from this project to reuse"`,
            ],
        }] : []),
        // Build the Docker image with build-time env vars and caching
        {
            name: 'gcr.io/cloud-builders/docker',
            entrypoint: 'bash',
            args: [
                '-c',
                dockerBuildCommand(
                    '-t', escapeBashArg(imageName),
                    '-t', escapeBashArg(latestImageName),
                    // Only for a tenant's own Dockerfile. The generated one has several stages,
                    // and the published image holds just the last, so there is nothing useful to
                    // reuse. Worse, one layer taken from it cut the 'builder' build further down
                    // off from this build's layers, and the whole app was built a second time.
                    ...(isDockerFramework ? ['--cache-from', VERIFIED_CACHE_IMAGE] : []),
                    '--label', escapeBashArg(`${IMAGE_OWNER_LABEL}=${deployifyProjectId || ''}`),
                    '-f', escapeBashArg(`${workDir}/Dockerfile`),
                )
            ],
            // Build-arg VALUES live here, not on the command line - see the note above.
            ...(dockerBuildStepEnv.length > 0 ? { env: dockerBuildStepEnv } : {}),
            dir: '/workspace',
        },
        // Push to Artifact Registry (commit SHA tag)
        {
            name: 'gcr.io/cloud-builders/docker',
            args: ['push', imageName],
        },
        // Push to Artifact Registry (latest tag)
        {
            name: 'gcr.io/cloud-builders/docker',
            args: ['push', latestImageName],
        },
        // Build 'builder' target to extract cache (Skip for Docker framework)
        ...(isDockerFramework ? [] : [{
            name: 'gcr.io/cloud-builders/docker',
            entrypoint: 'bash',
            args: [
                '-c',
                dockerBuildCommand(
                    '--target', 'builder',
                    '-t', escapeBashArg(`${imageName}-builder`),
                    '-f', escapeBashArg(`${workDir}/Dockerfile`),
                )
            ],
            ...(dockerBuildStepEnv.length > 0 ? { env: dockerBuildStepEnv } : {}),
            dir: '/workspace',
        }]),
        // Ensure Cloud Run Service Agent and Default Compute SA have access to secrets and Cloud SQL
        ...(!runtimeServiceAccount && (secretResourceNames.length > 0 || cloudSqlInstances.length > 0) ? [{
            name: 'gcr.io/google.com/cloudsdktool/cloud-sdk',
            entrypoint: 'bash',
            args: [
                '-c',
                `PROJECT_NUMBER=$(gcloud projects describe ${gcpProjectId} --format="value(projectNumber)") && \
                 RUN_SERVICE_AGENT="service-\$\${PROJECT_NUMBER}@serverless-robot-prod.iam.gserviceaccount.com" && \
                 COMPUTE_SA="\$\${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" && \
                 ${secretResourceNames.length > 0 ? `for secret in ${secretResourceNames.join(' ')}; do \
                   gcloud secrets add-iam-policy-binding $\${secret} --member="serviceAccount:$\${RUN_SERVICE_AGENT}" --role="roles/secretmanager.secretAccessor" --quiet || echo "Warning: Could not grant secret access to $\${RUN_SERVICE_AGENT}"; \
                   gcloud secrets add-iam-policy-binding $\${secret} --member="serviceAccount:$\${COMPUTE_SA}" --role="roles/secretmanager.secretAccessor" --quiet || echo "Warning: Could not grant secret access to $\${COMPUTE_SA}"; \
                 done` : 'echo "No secrets to bind"'} && \
                 ${cloudSqlInstances.length > 0 ? `gcloud projects add-iam-policy-binding ${gcpProjectId} --member="serviceAccount:$\${RUN_SERVICE_AGENT}" --role="roles/cloudsql.client" --quiet || echo "Warning: Could not grant Cloud SQL client role to $\${RUN_SERVICE_AGENT}"; \
                   gcloud projects add-iam-policy-binding ${gcpProjectId} --member="serviceAccount:$\${RUN_SERVICE_AGENT}" --role="roles/cloudsql.instanceUser" --quiet || echo "Warning: Could not grant Cloud SQL instance user role to $\${RUN_SERVICE_AGENT}"; \
                 gcloud projects add-iam-policy-binding ${gcpProjectId} --member="serviceAccount:$\${COMPUTE_SA}" --role="roles/cloudsql.client" --quiet || echo "Warning: Could not grant Cloud SQL client role to $\${COMPUTE_SA}"; \
                   gcloud projects add-iam-policy-binding ${gcpProjectId} --member="serviceAccount:$\${COMPUTE_SA}" --role="roles/cloudsql.instanceUser" --quiet || echo "Warning: Could not grant Cloud SQL instance user role to $\${COMPUTE_SA}"` : 'echo "No Cloud SQL instances to bind"'}`,
            ],
        }] : []),
        // Extract and Save Cache to GCS (Non-blocking)
        // Note: Running in dir: workDir, so relative paths work as expected
        ...(isDockerFramework || !cacheObject ? [] : [{
            name: 'gcr.io/cloud-builders/docker',
            entrypoint: 'bash',
            dir: workDir,
            args: [
                '-c',
                `{
  rm -rf .build_cache_export && \
  docker create --name cache_extractor ${imageName}-builder && \
  mkdir -p .build_cache_export && \
  (docker cp cache_extractor:/app/${cachePath} .build_cache_export/cache || echo "No ${cachePath} found") && \
  docker rm cache_extractor && \
  if [ -d .build_cache_export/cache ]; then \
    tar -czf /tmp/cache.tgz -C .build_cache_export cache && \
    (gsutil mb gs://${CACHE_BUCKET} || true) && \
    gsutil cp /tmp/cache.tgz ${cacheObject}; \
  else \
    echo "No cache to save"; \
  fi
} || echo "Cache save failed, ignoring..."`
            ],
        }]),
        // Write the runtime env file, only when the inline flag would exceed the arg cap.
        ...(runtimeEnvFileStepEnv ? [{
            name: 'node:20-alpine',
            entrypoint: 'node',
            args: ['-e', RUNTIME_ENV_WRITER],
            env: runtimeEnvFileStepEnv,
        }] : []),
        // Deploy to Cloud Run
        {
            name: 'gcr.io/google.com/cloudsdktool/cloud-sdk',
            entrypoint: 'gcloud',
            args: [
                'run', 'deploy', serviceName,
                '--image', imageName,
                '--region', region,
                '--platform', 'managed',
                '--allow-unauthenticated',
                '--memory', resources?.memory || config.cloudRun.memory,
                '--cpu', (resources?.cpu || config.cloudRun.cpu).toString(),
                '--min-instances', instanceBounds.min.toString(),
                '--max-instances', instanceBounds.max.toString(),
                '--port', config.cloudRun.port.toString(),
                '--timeout', `${config.cloudRun.timeout}s`,
                ...ownershipLabelArgs,
                ...(runtimeServiceAccount ? ['--service-account', runtimeServiceAccount] : []),
                ...(healthCheckPath ? ['--startup-probe-path', healthCheckPath, '--liveness-probe-path', healthCheckPath] : []),
                ...(cloudSqlInstances.length > 0 ? ['--add-cloudsql-instances', Array.from(new Set(cloudSqlInstances)).join(',')] : []),
                ...(needsVpc ? [`--network=${vpcNetwork}`, `--subnet=${vpcSubnet}`, '--vpc-egress=private-ranges-only'] : []),
                ...envArgs,
                ...(Object.keys(runtimeSecrets).length > 0 ? ['--set-secrets', Object.entries(runtimeSecrets).map(([k, v]) => {
                    // Use standard k=secret:version or k=projects/project/secrets/secret/versions/version
                    if (v.startsWith('projects/')) {
                        // Ensure version is appended for full resource names
                        return v.includes('/versions/') ? `${k}=${v}` : `${k}=${v}/versions/latest`;
                    }
                    // Extract SECRET_NAME:VERSION from projects/PROJECT_ID/secrets/SECRET_NAME/versions/VERSION (legacy/shorthand)
                    const parts = v.split('/');
                    const secretName = parts[3] || v;
                    const version = parts[5] || 'latest';
                    return `${k}=${secretName}:${version}`;
                }).join(',')] : []),
            ],
        },
        // Route 100% traffic to the latest revision
        // This is critical - without this, traffic may stay on old revisions
        {
            name: 'gcr.io/google.com/cloudsdktool/cloud-sdk',
            entrypoint: 'gcloud',
            args: [
                'run', 'services', 'update-traffic', serviceName,
                '--region', region,
                '--to-latest',
            ],
        },
        // Explicitly set IAM policy to allow unauthenticated access
        // Using longer delays and multiple retries for reliability
        {
            name: 'gcr.io/google.com/cloudsdktool/cloud-sdk',
            entrypoint: 'bash',
            args: [
                '-c',
                `echo "Waiting for service to be ready..." && sleep 15 && gcloud run services add-iam-policy-binding ${serviceName} --region=${region} --project=${gcpProjectId} --member="allUsers" --role="roles/run.invoker" --quiet || (echo "Retry 1..." && sleep 10 && gcloud run services add-iam-policy-binding ${serviceName} --region=${region} --project=${gcpProjectId} --member="allUsers" --role="roles/run.invoker" --quiet) || (echo "Retry 2..." && sleep 10 && gcloud run services add-iam-policy-binding ${serviceName} --region=${region} --project=${gcpProjectId} --member="allUsers" --role="roles/run.invoker" --quiet) || echo "Warning: Could not set IAM policy - you may need to set it manually"`,
            ],
        },
        // Get the service URL
        {
            name: 'gcr.io/google.com/cloudsdktool/cloud-sdk',
            entrypoint: 'bash',
            args: [
                '-c',
                `gcloud run services describe ${serviceName} --region=${region} --format='value(status.url)' > /workspace/service_url.txt && echo "Deployed to: $(cat /workspace/service_url.txt)"`,
            ],
        },
    ];

    // Inject automated migration steps BEFORE deployment if applicable
    if (migrations.length > 0) {
        // Find the index of the 'Deploy to Cloud Run' step
        const deployStepIndex = commonSteps.findIndex(step =>
            step.name === 'gcr.io/google.com/cloudsdktool/cloud-sdk' &&
            step.entrypoint === 'gcloud' &&
            step.args.includes('run') &&
            step.args.includes('deploy')
        );

        if (deployStepIndex !== -1) {
            const migrationSteps = migrations.map((m, i) => tenantCommandStep({
                command: m.command,
                workDir,
                envKey: m.envKey,
                connectionString: m.connectionString,
                id: `migration-${i}`,
            }));

            // Insert migration steps before deployment
            commonSteps.splice(deployStepIndex, 0, ...migrationSteps);
        }
    }

    // If gitToken is provided, use manual clone step instead of connectedRepository
    if (gitToken) {
        return {
            steps: [
                // Step 0: Clone repository using token
                {
                    name: 'gcr.io/cloud-builders/git',
                    entrypoint: 'bash',
                    args: [
                        '-c',
                        // git keeps the clone address, token included, in .git/config. The
                        // whole folder is then copied into the image build, where the tenant's
                        // packages and scripts run, so the token is taken out right away. .git
                        // itself stays: some builds read the commit id from it.
                        `git clone ${escapeBashArg(`https://x-access-token:${gitToken}@github.com/${repoFullName}`)} . && ` +
                        `git remote set-url origin ${escapeBashArg(`https://github.com/${repoFullName}.git`)} && ` +
                        // Older git versions also write the clone address into the reflog.
                        `git reflog expire --expire=now --all && ` +
                        `git checkout ${escapeBashArg(commitSha)}`,
                    ],
                },
                ...commonSteps
            ],
            images: [imageName, latestImageName],
            options: {
                logging: 'CLOUD_LOGGING_ONLY',
                machineType: 'UNSPECIFIED',
            },
            timeout: buildTimeout ? `${buildTimeout}s` : '1800s',
            tags: ['deployify', projectSlug, branch],
        };
    }

    return {
        // Use connected GitHub repository (2nd-gen Cloud Build repos)
        source: {
            connectedRepository: {
                // Format: projects/{project}/locations/{location}/connections/{connection}/repositories/{repo}
                repository: `${gcpPath`projects/${gcpProjectId}/locations/${region}`}/connections/deployify-github/repositories/${repoName}`,
                revision: commitSha,
            },
        },
        steps: commonSteps,
        images: [imageName, latestImageName],
        options: {
            logging: 'CLOUD_LOGGING_ONLY',
            // Use UNSPECIFIED (default) machine type for better quota availability
            machineType: 'UNSPECIFIED',
        },
        timeout: buildTimeout ? `${buildTimeout}s` : '1800s', // Default 30 minutes or custom
        tags: ['deployify', projectSlug, branch],
    };
}

/**
 * Submit a build to Cloud Build using service account credentials
 */
/** Cloud Build rejects any single build-step argument longer than this. */
export const CLOUD_BUILD_MAX_ARG = 10000;

/**
 * First step argument that exceeds Cloud Build's per-argument limit, if any.
 * Exported so the limit can be asserted in tests rather than rediscovered in production.
 */
export function findOverlongStepArg(
    buildConfig: unknown
): { step: number; arg: number; length: number } | null {
    const steps = (buildConfig as { steps?: Array<{ args?: unknown[] }> })?.steps;
    if (!Array.isArray(steps)) return null;

    for (let i = 0; i < steps.length; i++) {
        const args = steps[i]?.args;
        if (!Array.isArray(args)) continue;
        for (let j = 0; j < args.length; j++) {
            const length = String(args[j] ?? '').length;
            if (length > CLOUD_BUILD_MAX_ARG) {
                return { step: i, arg: j, length };
            }
        }
    }
    return null;
}

export async function submitCloudBuild(
    buildConfig: object,
    projectRegion?: string | null
): Promise<{ buildId: string; logUrl: string; operationName: string }> {
    // Fail with something actionable instead of Cloud Build's
    // "invalid build: invalid .steps field: build step N arg M too long (max: 10000)",
    // which names no variable and arrives only after a deployment record already exists.
    const tooLong = findOverlongStepArg(buildConfig);
    if (tooLong) {
        throw new Error(
            `Cannot submit build: step ${tooLong.step} argument ${tooLong.arg} is ` +
            `${tooLong.length} characters, over Cloud Build's ${CLOUD_BUILD_MAX_ARG} limit. ` +
            `This is almost always one very large environment variable. Shorten it, or store ` +
            `it in Secret Manager and reference it from the connector instead of inlining it.`
        );
    }

    let accessToken: string;
    try {
        accessToken = await getGcpAccessToken();
    } catch {
        throw new Error('Cloud Build submission requires running on GCP or having application default credentials configured. For local testing, use the simulation mode.');
    }

    // Use project-specific region or fall back to global config
    const region = projectRegion || config.gcp.region || process.env.GCP_REGION || 'asia-south1';
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;

    // The build pushes to {region}-docker.pkg.dev, and Artifact Registry repositories are
    // regional. Without this, deploying to a region that was never bootstrapped builds the
    // image and then fails at the push, long after the user sees the build start.
    await ensureImageRepositoryExists(region);

    // Use regional endpoint for connected repositories
    // Format: /projects/{project}/locations/{location}/builds
    const response = await fetch(
        `${CLOUD_BUILD_API}/${gcpPath`projects/${gcpProjectId}/locations/${region}`}/builds`,
        {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(withBuildAccount(buildConfig)),
        }
    );

    if (!response.ok) {
        const error = await response.text();
        console.error('Cloud Build error:', error);
        throw new Error(`Cloud Build submission failed: ${error}`);
    }

    const data = await response.json();

    return {
        buildId: data.metadata?.build?.id || data.name?.split('/').pop() || 'unknown',
        logUrl: data.metadata?.build?.logUrl || `https://console.cloud.google.com/cloud-build/builds?project=${gcpProjectId}`,
        operationName: data.name,
    };
}

/**
 * Get build status from Cloud Build
 */
export async function getBuildStatus(
    buildId: string,
    projectRegion?: string | null
): Promise<{
    status: 'QUEUED' | 'WORKING' | 'SUCCESS' | 'FAILURE' | 'TIMEOUT' | 'INTERNAL_ERROR' | 'EXPIRED' | 'CANCELLED' | 'STATUS_UNKNOWN';
    logUrl: string;
    startTime?: string;
    finishTime?: string;
    serviceUrl?: string;
}> {
    // Get access token
    const accessToken = await getGcpAccessToken();

    // Use project-specific region or fall back to global config
    const region = projectRegion || config.gcp.region || process.env.GCP_REGION || 'asia-south1';
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;

    // Use regional endpoint for builds in a specific region
    const response = await fetch(
        `${CLOUD_BUILD_API}/${gcpPath`projects/${gcpProjectId}/locations/${region}/builds/${buildId}`}`,
        {
            headers: {
                'Authorization': `Bearer ${accessToken}`,
            },
        }
    );

    if (!response.ok) {
        throw new Error('Failed to get build status');
    }

    const data = await response.json();

    return {
        status: data.status || 'STATUS_UNKNOWN',
        logUrl: data.logUrl || '',
        startTime: data.startTime,
        finishTime: data.finishTime,
        serviceUrl: undefined, // Would need to parse from build logs
    };
}

/**
 * Map Cloud Build status to Deployment status
 */
export function mapBuildStatusToDeploymentStatus(
    buildStatus: string
): Deployment['status'] {
    switch (buildStatus) {
        case 'QUEUED':
        case 'PENDING':
            return 'queued';
        case 'WORKING':
            return 'building';
        case 'SUCCESS':
            return 'ready';
        case 'FAILURE':
        case 'TIMEOUT':
        case 'INTERNAL_ERROR':
        case 'EXPIRED':
            return 'error';
        case 'CANCELLED':
            return 'cancelled';
        default:
            return 'queued';
    }
}

/**
 * Cancel a running build
 */
export async function cancelBuild(buildId: string, projectRegion?: string | null): Promise<void> {
    const accessToken = await getGcpAccessToken();

    // Use project-specific region or fall back to global config
    const region = projectRegion || config.gcp.region || process.env.GCP_REGION || 'asia-south1';
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;

    // Use regional endpoint
    const response = await fetch(
        `${CLOUD_BUILD_API}/${gcpPath`projects/${gcpProjectId}/locations/${region}/builds/${buildId}`}:cancel`,
        {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${accessToken}`,
            },
        }
    );

    if (!response.ok) {
        throw new Error('Failed to cancel build');
    }
}

/**
 * Get Cloud Run service URL
 */
export async function getCloudRunServiceUrl(serviceName: string, projectRegion?: string | null): Promise<string | null> {
    let accessToken: string;
    try {
        accessToken = await getGcpAccessToken();
    } catch {
        return null;
    }

    // Use project-specific region or fall back to global config
    const region = projectRegion || config.gcp.region || process.env.GCP_REGION || 'asia-south1';
    const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;

    const response = await fetch(
        `https://run.googleapis.com/v2/${gcpPath`projects/${gcpProjectId}/locations/${region}/services/${serviceName}`}`,
        {
            headers: {
                'Authorization': `Bearer ${accessToken}`,
            },
        }
    );

    if (!response.ok) {
        return null;
    }

    const data = await response.json();
    return data.uri || null;
}

/**
 * Fetch build logs content from GCS
 */
export async function getBuildLogsContent(buildId: string, projectRegion?: string | null): Promise<string | null> {
    try {
        const accessToken = await getGcpAccessToken();
        const region = projectRegion || config.gcp.region || process.env.GCP_REGION || 'asia-south1';
        const gcpProjectId = config.gcp.projectId || process.env.GCP_PROJECT_ID;

        // 1. Get Build details to find logsBucket
        const buildResponse = await fetch(
            `${CLOUD_BUILD_API}/${gcpPath`projects/${gcpProjectId}/locations/${region}/builds/${buildId}`}`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
        );

        if (!buildResponse.ok) return null;
        const buildData = await buildResponse.json();

        // logsBucket is like "gs://project_id_cloudbuild/logs"
        // We need the bucket name.
        // It seems logsBucket usually points to the folder?
        // Actually, the logsBucket field in Build resource is the Google Cloud Storage bucket where logs are written.
        // Example: "gs://[PROJECT_ID].cloudbuild-logs.googleusercontent.com"
        // The log file is usually at log-[BUILD_ID].txt

        let logsBucket = buildData.logsBucket;
        if (!logsBucket) return null;

        if (logsBucket.startsWith('gs://')) {
            logsBucket = logsBucket.replace('gs://', '');
        }

        // 2. Fetch log content from Storage JSON API
        const logFilename = `log-${buildId}.txt`;
        const storageResponse = await fetch(
            `https://storage.googleapis.com/storage/v1/b/${logsBucket}/o/${logFilename}?alt=media`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
        );

        if (!storageResponse.ok) {
            console.error('Failed to fetch logs from storage:', await storageResponse.text());
            return null;
        }

        return await storageResponse.text();
    } catch (e) {
        console.error('Error fetching build logs:', e);
        return null;
    }
}

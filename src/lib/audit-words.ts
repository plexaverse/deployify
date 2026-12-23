/** Plain wording for the activity list. Anything not listed falls back to the stored action name. */
const WORDS: Record<string, string> = {
    'deployment.cancelled': 'Cancelled a deploy',
    'deployment.created': 'Started a deploy',
    'deployment.rollback': 'Rolled back',
    'deployment.usage_limit': 'A deploy was stopped by the plan limit',
    'domain.created': 'Added a domain',
    'domain.deleted': 'Removed a domain',
    'env.secret_revealed': 'Looked at a secret',
    'env_var.created': 'Added a variable',
    'env_var.deleted': 'Deleted a variable',
    'env_var.updated': 'Changed a variable',
    'project.created': 'Created a project',
    'project.deleted': 'Deleted a project',
    'project.repo_binding_refused': 'A repo was refused',
    'project.repo_binding_unverified': 'Connected a repo that could not be verified',
    'project.updated': 'Changed project settings',
    'storage.autoscaled': 'A database changed size by itself',
    'storage.cloned': 'Copied a database',
    'storage.connection_exported': 'Exported a database connection',
    'storage.created': 'Added a database',
    'storage.deleted': 'Deleted a database',
    'storage.export': 'Exported data',
    'storage.heal_connection_pool': 'Reset database connections',
    'storage.import': 'Imported data',
    'storage.instance_superseded': 'A database was replaced',
    'storage.maintenance_aligned': 'Set the maintenance window',
    'storage.maintenance_run': 'Ran maintenance',
    'storage.reconcile_drift': 'Matched settings with Google Cloud',
    'storage.replica.created': 'Added a replica',
    'storage.replica.deleted': 'Deleted a replica',
    'storage.replica.promoted': 'Promoted a replica',
    'storage.resource_adopted': 'Connected an existing database',
    'storage.resource_reclaimed': 'Took back an unused database',
    'storage.rotated': 'Changed a database password',
    'storage.run_benchmark': 'Ran a speed test',
    'storage.security_remediate': 'Fixed a security finding',
    'storage.updated': 'Changed a database',
    'user.login': 'Signed in',
};

export function auditAction(action: string): string {
    return WORDS[action] || action.replace(/[._]/g, ' ').replace(/^./, (first) => first.toUpperCase());
}

/** The name or key an event is about, if it recorded one. */
export function auditSubject(details: unknown): string {
    if (!details || typeof details !== 'object') return '';
    const record = details as Record<string, unknown>;
    const found = ['projectName', 'name', 'storageName', 'key', 'domain', 'branch'].map((field) => record[field]).find((value) => typeof value === 'string' && value);
    return (found as string) || '';
}

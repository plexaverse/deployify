import { isGcpProjectId } from '@/lib/gcp/path';

/**
 * Shape checks for connector fields that a tenant types and that later become part of a
 * Google Cloud path, a database name or a build command.
 *
 * Only a value that CHANGED is checked. The dashboard resends every field on each save, so
 * checking unchanged ones would lock the owner of an old, odd-looking connector out of
 * editing it. Those old values are still refused where they are used (src/lib/gcp/path.ts).
 */
export interface ConnectorInput {
    region?: unknown;
    metadata?: { region?: unknown } | null;
    providerProjectId?: unknown;
    branchingSettings?: { template?: unknown } | null;
}

interface StoredConnector {
    metadata?: Record<string, unknown>;
    providerProjectId?: string;
    branchingSettings?: { template?: string };
}

const isBlank = (value: unknown) => value === undefined || value === null || value === '';

// Wide on purpose: covers us-east1, us-east-1 (Supabase), aws-us-east-1 (Neon), US, nam5.
const LOCATION = /^[A-Za-z0-9-]{1,40}$/;

/** A preview database name template: plain text plus {base} and {identifier}. */
export function isValidBranchTemplate(template: unknown): boolean {
    if (typeof template !== 'string' || template.length > 100) return false;
    return /^[A-Za-z0-9_-]*$/.test(template.replaceAll('{base}', '').replaceAll('{identifier}', ''));
}

/** Returns a message for the user, or null when the input is fine. */
export function validateConnectorInput(input: ConnectorInput, stored?: StoredConnector): string | null {
    const storedRegion = stored?.metadata?.region;
    for (const region of [input.region, input.metadata?.region]) {
        if (isBlank(region) || region === storedRegion) continue;
        if (typeof region !== 'string' || !LOCATION.test(region)) {
            return 'Region is not valid. Use a region name such as asia-south1.';
        }
    }

    const { providerProjectId } = input;
    if (!isBlank(providerProjectId) && providerProjectId !== stored?.providerProjectId && !isGcpProjectId(providerProjectId)) {
        return 'Google Cloud project ID is not valid. Use the project ID (for example my-project-123), not its name or number.';
    }

    const template = input.branchingSettings?.template;
    if (!isBlank(template) && template !== stored?.branchingSettings?.template && !isValidBranchTemplate(template)) {
        return 'Preview database template can only contain letters, numbers, _ and -, plus {base} and {identifier}.';
    }

    return null;
}

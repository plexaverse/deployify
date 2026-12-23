import { Status } from '@/components/kit';
import { deploymentStatus } from '@/lib/deployment-view';

export function StatusBadge({ status, className }: { status: string; className?: string }) {
    const { label, tone, pulse } = deploymentStatus(status);
    return <Status tone={tone} pulse={pulse} className={className}>{label}</Status>;
}

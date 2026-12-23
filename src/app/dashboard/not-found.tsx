import Link from 'next/link';
import { EmptyState } from '@/components/EmptyState';
import { PageBody } from '@/components/kit';
import { buttonVariants } from '@/components/ui/button';

export default function DashboardNotFound() {
    return (
        <PageBody>
            <EmptyState title="There is no page here" description="The project may have been deleted, or you may not have access to it." action={<Link href="/dashboard" className={buttonVariants({})}>Back to projects</Link>} />
        </PageBody>
    );
}

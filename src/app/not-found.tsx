import Link from 'next/link';
import { Notice } from '@/components/Notice';
import { buttonVariants } from '@/components/ui/button';

export default function NotFound() {
    return (
        <Notice title="There is no page here." text="The link may be old, or it may have a typing mistake.">
            <Link href="/" className={buttonVariants({ size: 'lg' })}>Go to Deployify</Link>
        </Notice>
    );
}

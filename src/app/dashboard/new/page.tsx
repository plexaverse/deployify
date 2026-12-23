import { redirect } from 'next/navigation';

/** Old address of the new project page. */
export default function OldNewProjectPage() {
    redirect('/new');
}

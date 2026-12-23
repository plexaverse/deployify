import { Suspense } from 'react';
import { SharedView } from './SharedView';

export default function SharedDashboardPage() {
    return (
        <Suspense>
            <SharedView />
        </Suspense>
    );
}

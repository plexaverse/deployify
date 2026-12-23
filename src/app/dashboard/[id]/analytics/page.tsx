'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { BarChart3 } from 'lucide-react';
import { TopList, TrafficChart, TrafficNumbers, VisitorSpeed } from '@/components/analytics/AnalyticsCharts';
import { DeploymentMetricsCharts } from '@/components/analytics/DeploymentMetricsCharts';
import { RealtimeVisitors } from '@/components/analytics/RealtimeVisitors';
import { EmptyState } from '@/components/EmptyState';
import { PageBody, PageHead } from '@/components/kit';
import { ProjectPending, useProject } from '@/components/ProjectState';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Skeleton } from '@/components/ui/skeleton';
import { hostOf } from '@/lib/deployment-view';
import { useStore } from '@/store';

// The API counts in days, so "24 hours" is one day.
const PERIODS = [{ value: '1d', label: '24 hours' }, { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' }];

export default function ProjectAnalyticsPage() {
    const project = useProject();
    const router = useRouter();
    const pathname = usePathname();
    const requested = useSearchParams().get('period');
    const period = PERIODS.some((p) => p.value === requested) ? requested! : '30d';
    const { analyticsData, isLoadingAnalytics, fetchProjectAnalytics, currentDeployments } = useStore();
    const projectId = project?.id;

    useEffect(() => {
        if (projectId) fetchProjectAnalytics(projectId, period);
    }, [projectId, period, fetchProjectAnalytics]);

    if (!project) return <ProjectPending />;

    // With no visits the API fills in example figures. Those are not shown: they are not this site's.
    const stats = analyticsData && !analyticsData.isPlaceholder ? analyticsData : null;
    const noVisits = analyticsData?.placeholderReason === 'no-data';

    return (
        <PageBody>
            <PageHead
                label={project.name}
                title="Analytics."
                lead={project.customDomain || hostOf(project.productionUrl) || 'Who visits, and how fast the site is for them.'}
                actions={
                    <>
                        <RealtimeVisitors projectId={project.id} />
                        <SegmentedControl options={PERIODS} value={period} onChange={(value) => router.replace(`${pathname}?period=${value}`, { scroll: false })} />
                    </>
                }
            />

            {isLoadingAnalytics && !analyticsData ? (
                <div role="status" aria-label="Loading analytics" className="grid gap-5">
                    <Skeleton className="h-28 rounded-3xl" />
                    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                        <Skeleton className="h-96 rounded-3xl" />
                        <Skeleton className="h-96 rounded-3xl" />
                    </div>
                </div>
            ) : stats ? (
                <div className="grid gap-5">
                    <TrafficNumbers data={stats} />
                    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                        <div className="grid min-w-0 gap-5">
                            <TrafficChart data={stats} />
                            <div className="grid gap-5 md:grid-cols-2">
                                <TopList title="Where they come from" empty="No sources recorded." rows={stats.sources.map((s) => ({ name: s.source, visitors: s.visitors }))} />
                                <TopList title="Countries" empty="No countries recorded." rows={stats.locations.map((l) => ({ name: l.country, visitors: l.visitors }))} />
                            </div>
                        </div>
                        <VisitorSpeed data={stats} />
                    </div>
                </div>
            ) : noVisits ? (
                <EmptyState
                    title="No visits recorded yet"
                    icon={BarChart3}
                    description="Numbers appear here after people open the live site. Try a longer period if you expected some."
                />
            ) : (
                <EmptyState
                    title="Analytics did not load"
                    icon={BarChart3}
                    description="Your site is not affected. Only the numbers are missing."
                    action={<Button onClick={() => fetchProjectAnalytics(project.id, period)} loading={isLoadingAnalytics}>Try again</Button>}
                />
            )}

            <DeploymentMetricsCharts deployments={currentDeployments} />
        </PageBody>
    );
}

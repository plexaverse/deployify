import { Check, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';

const PLANS = ['free', 'pro', 'team', 'enterprise'] as const;
const NAMES = { free: 'Free', pro: 'Pro', team: 'Team', enterprise: 'Enterprise' };

const ROWS: { name: string; values: Record<(typeof PLANS)[number], string | boolean> }[] = [
    { name: 'Projects', values: { free: '3', pro: '10', team: '50', enterprise: 'No limit' } },
    { name: 'People', values: { free: '1', pro: '1', team: '5', enterprise: 'No limit' } },
    { name: 'Deploys a month', values: { free: '20', pro: '1,000', team: '5,000', enterprise: 'No limit' } },
    { name: 'Build minutes a month', values: { free: '100', pro: '1,000', team: '5,000', enterprise: 'No limit' } },
    { name: 'Bandwidth a month', values: { free: '5 GB', pro: '100 GB', team: '500 GB', enterprise: 'No limit' } },
    { name: 'Community support', values: { free: true, pro: true, team: true, enterprise: true } },
    { name: 'Email support', values: { free: false, pro: 'Standard', team: 'Priority', enterprise: 'Dedicated' } },
    { name: 'SLA', values: { free: false, pro: false, team: '99.9%', enterprise: '99.99%' } },
];

export function ComparePlansTable({ currentPlanId }: { currentPlanId?: string }) {
    return (
        <div className="overflow-x-auto">
            <table className="data-table min-w-[560px]">
                <thead>
                    <tr>
                        <th><span className="sr-only">What is included</span></th>
                        {PLANS.map((plan) => (
                            <th key={plan} className={cn(plan === currentPlanId && '!font-bold !text-[var(--foreground)]')}>
                                {NAMES[plan]}{plan === currentPlanId && ' (yours)'}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {ROWS.map((row) => (
                        <tr key={row.name}>
                            <td>{row.name}</td>
                            {PLANS.map((plan) => {
                                const value = row.values[plan];
                                return (
                                    <td key={plan} className={cn(plan === currentPlanId && 'font-semibold !text-[var(--foreground)]')}>
                                        {value === true ? <Check className="h-4 w-4" aria-label="Included" /> : value === false ? <Minus className="h-4 w-4 opacity-50" aria-label="Not included" /> : value}
                                    </td>
                                );
                            })}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

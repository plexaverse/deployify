'use client';

import { useEffect } from 'react';
import Script from 'next/script';
import { toast } from 'sonner';
import { ComparePlansTable } from '@/components/billing/ComparePlansTable';
import { EmptyState } from '@/components/EmptyState';
import { BarRow, Eyebrow, PageBody, PageHead, Panel, PanelTitle, Status } from '@/components/kit';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useStore } from '@/store';

declare global {
    interface Window {
        Razorpay: new (options: RazorpayOptions) => RazorpayInstance;
    }
}

interface RazorpayOptions {
    key: string;
    amount: number;
    currency: string;
    name: string;
    description: string;
    order_id: string;
    handler: (response: RazorpayResponse) => Promise<void>;
    modal: {
        ondismiss: () => void;
    };
}

interface RazorpayResponse {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
}

interface RazorpayErrorResponse {
    error: { description: string };
}

interface RazorpayInstance {
    on: (event: string, handler: (response: RazorpayErrorResponse) => void) => void;
    open: () => void;
}

const PLANS = [
    { id: 'free', name: 'Free', price: '₹0', includes: '3 projects, 20 deploys, 100 build minutes, 5 GB' },
    { id: 'pro', name: 'Pro', price: '₹1,500', includes: '10 projects, 1,000 deploys, 1,000 build minutes, 100 GB' },
    { id: 'team', name: 'Team', price: '₹5,000', includes: '50 projects, 5,000 deploys, 5,000 build minutes, 500 GB' },
    { id: 'enterprise', name: 'Enterprise', price: '₹15,000', includes: 'No limits' },
];

const SALES_EMAIL = process.env.NEXT_PUBLIC_SALES_EMAIL || 'sales@deployify.io';

const gigabytes = (bytes: number) => {
    const value = bytes / 1024 ** 3;
    return `${value >= 10 || value === 0 ? Math.round(value) : value.toFixed(1)} GB`;
};

export default function BillingPage() {
    const {
        usageData,
        invoices,
        isLoadingBilling,
        billingError,
        upgradingTierId,
        setUpgradingTierId,
        fetchBillingData
    } = useStore();

    useEffect(() => {
        fetchBillingData();
    }, [fetchBillingData]);

    const handleUpgrade = async (tierId: string) => {
        if (tierId === 'free') return; // Free is default

        setUpgradingTierId(tierId);
        try {
            const res = await fetch('/api/billing/checkout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tierId }),
            });

            const data = await res.json();

            if (!res.ok) {
                throw new Error(data.error || 'Could not start the payment');
            }

            // Handle redirect if provided (e.g. Stripe or Razorpay Payment Links)
            if (data.url) {
                window.location.href = data.url;
                return;
            }

            // Handle Razorpay Modal
            if (!window.Razorpay) {
                throw new Error('The payment window did not load. Please refresh the page.');
            }

            const options = {
                key: data.keyId,
                amount: data.amount,
                currency: data.currency,
                name: 'Deployify',
                description: `${PLANS.find((plan) => plan.id === tierId)?.name || tierId} plan`,
                order_id: data.orderId,
                handler: async function (response: RazorpayResponse) {
                    try {
                        const verifyRes = await fetch('/api/billing/verify', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                orderId: response.razorpay_order_id,
                                paymentId: response.razorpay_payment_id,
                                signature: response.razorpay_signature,
                                tierId: tierId // Pass tierId from closure
                            }),
                        });

                        const verifyData = await verifyRes.json();

                        if (verifyRes.ok) {
                            toast.success('Payment received. Your new plan is on.');
                            setUpgradingTierId(null);
                            fetchBillingData();
                        } else {
                            throw new Error(verifyData.error || 'The payment could not be confirmed');
                        }
                    } catch (err) {
                        console.error('Verification error:', err);
                        toast.error('The payment went through, but the plan did not change. Please write to support, and do not pay again.');
                        setUpgradingTierId(null);
                    }
                },
                modal: {
                    ondismiss: function () {
                        setUpgradingTierId(null);
                    }
                }
            };

            const rzp1 = new window.Razorpay(options);
            rzp1.on('payment.failed', function (response: RazorpayErrorResponse) {
                toast.error(response.error.description);
                setUpgradingTierId(null);
            });
            rzp1.open();

        } catch (err) {
            console.error(err);
            toast.error(err instanceof Error ? err.message : 'Could not start the payment');
            setUpgradingTierId(null);
        }
    };

    if (isLoadingBilling) {
        return (
            <PageBody>
                <div role="status" aria-label="Loading billing" className="grid gap-8">
                    <Skeleton className="h-16 w-80 max-w-full rounded-2xl lg:ml-[240px]" />
                    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                        <Skeleton className="h-96 rounded-3xl" />
                        <Skeleton className="h-96 rounded-3xl" />
                    </div>
                </div>
            </PageBody>
        );
    }

    if (billingError || !usageData) {
        return (
            <PageBody>
                <EmptyState title="Billing did not load" description="Your plan and your sites are not affected." action={<Button onClick={() => fetchBillingData()}>Try again</Button>} />
            </PageBody>
        );
    }

    const { usage, limits, tier } = usageData;
    const current = PLANS.find((plan) => plan.id === tier.id) || PLANS[0];
    const currentIndex = PLANS.indexOf(current);

    // JSON has no Infinity, so "no limit" arrives as null.
    const meters = [
        { name: 'Deploys', used: usage.deployments, limit: limits.deployments, show: (v: number) => v.toLocaleString('en-IN') },
        { name: 'Build minutes', used: usage.buildMinutes, limit: limits.buildMinutes, show: (v: number) => Math.round(v).toLocaleString('en-IN') },
        { name: 'Bandwidth', used: usage.bandwidth, limit: limits.bandwidth, show: gigabytes },
    ].map((meter) => ({ ...meter, percent: meter.limit && Number.isFinite(meter.limit) ? (meter.used / meter.limit) * 100 : null }));
    const highest = Math.max(0, ...meters.map((meter) => meter.percent ?? 0));

    return (
        <PageBody>
            <Script src="https://checkout.razorpay.com/v1/checkout.js" />
            <PageHead
                label="Your account"
                title="Plan and billing."
                lead={highest >= 100
                    ? `You have reached a limit of the ${tier.name} plan this month.`
                    : highest >= 80
                        ? `You are close to a limit of the ${tier.name} plan this month.`
                        : `You are well inside the ${tier.name} plan this month.`}
            />

            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                <div className="grid min-w-0 gap-5">
                    <Panel tone="lavender">
                        <Eyebrow>Current plan</Eyebrow>
                        <p className="mt-2 flex flex-wrap items-baseline gap-x-4">
                            <span className="font-display text-5xl font-extrabold tracking-[-0.045em] sm:text-6xl">{current.name}</span>
                            <span className="text-lg font-semibold">{current.price} a month</span>
                        </p>
                        <p className="mt-3">{current.includes}</p>
                    </Panel>

                    <Panel id="plans" className="scroll-mt-6">
                        <PanelTitle sub="Prices are for one month.">Other plans</PanelTitle>
                        <ul className="mt-6 divide-y divide-[var(--border)]">
                            {PLANS.filter((plan) => plan !== current).map((plan) => (
                                <li key={plan.id} className="flex flex-wrap items-center gap-x-6 gap-y-3 py-5 first:pt-0 last:pb-0">
                                    <div className="min-w-0 flex-1 basis-56">
                                        <h3 className="text-lg font-bold">{plan.name}</h3>
                                        <p className="text-[0.9375rem] text-[var(--muted-foreground)]">{plan.includes}</p>
                                    </div>
                                    <span className="text-lg font-bold">{plan.price}</span>
                                    {/* Enterprise is agreed by mail. This must never open a payment. */}
                                    {plan.id === 'enterprise' ? (
                                        <a href={`mailto:${SALES_EMAIL}?subject=${encodeURIComponent('Enterprise plan enquiry')}`} className={buttonVariants({ variant: 'secondary' })}>Write to us</a>
                                    ) : plan.id !== 'free' && (
                                        <Button
                                            variant={PLANS.indexOf(plan) === currentIndex + 1 ? 'primary' : 'secondary'}
                                            onClick={() => handleUpgrade(plan.id)}
                                            loading={upgradingTierId === plan.id}
                                            disabled={!!upgradingTierId}
                                        >
                                            {PLANS.indexOf(plan) > currentIndex ? 'Move up' : 'Move down'}
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </Panel>

                    <Panel>
                        <PanelTitle className="mb-4">What each plan includes</PanelTitle>
                        <ComparePlansTable currentPlanId={tier.id} />
                    </Panel>

                    <Panel>
                        <PanelTitle className="mb-4">Invoices</PanelTitle>
                        {invoices.length === 0 ? (
                            <p className="text-[var(--muted-foreground)]">No invoices yet.</p>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="data-table">
                                    <thead><tr><th>Date</th><th>Number</th><th>Amount</th><th>Status</th><th><span className="sr-only">Download</span></th></tr></thead>
                                    <tbody>
                                        {invoices.map((invoice) => (
                                            <tr key={invoice.id}>
                                                <td className="whitespace-nowrap font-semibold !text-[var(--foreground)]">{new Date(invoice.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                                <td className="whitespace-nowrap font-mono">{invoice.invoiceNumber}</td>
                                                <td className="whitespace-nowrap tabular-nums">₹{invoice.total.toLocaleString('en-IN')}</td>
                                                <td>
                                                    <Status tone={invoice.status === 'paid' ? 'live' : invoice.status === 'pending' ? 'warn' : 'idle'}>
                                                        {invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1)}
                                                    </Status>
                                                </td>
                                                <td className="text-right"><a href={`/api/billing/invoices/${invoice.id}/download`} download className="font-semibold text-[var(--primary)] hover:underline">Download</a></td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </Panel>
                </div>

                <div className="grid min-w-0 gap-5">
                    <Panel tone="night" className="pb-28">
                        <PanelTitle>Used this month</PanelTitle>
                        <div className="mt-6 grid gap-5">
                            {meters.map((meter) => (
                                <BarRow
                                    key={meter.name}
                                    name={meter.name}
                                    value={meter.percent === null ? `${meter.show(meter.used)}, no limit` : `${meter.show(meter.used)} of ${meter.show(meter.limit)}`}
                                    percent={meter.percent ?? 0}
                                />
                            ))}
                        </div>
                    </Panel>
                    <Panel tone="glass">
                        <Eyebrow>If you reach a limit</Eyebrow>
                        <p className="mt-2 text-[var(--muted-foreground)]">New deploys stop until the month resets or you move up a plan. Sites that are already live stay up.</p>
                    </Panel>
                </div>
            </div>
        </PageBody>
    );
}

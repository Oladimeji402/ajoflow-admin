'use client';

import React, { useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { notifyError, notifySuccess } from '@/lib/toast';
import { useCachedQuery } from '@/lib/hooks/useCachedQuery';
import { Breadcrumbs, Callout, Panel, SkeletonRows, StatusBadge } from '@/components/admin/cooperatives/parts';

type Run = { id: string; ran_at: string; contributions: number; ledger_debits: number; contributions_total: number | string; ledger_total: number | string; missing_ledger: number; mismatched: number; orphaned_debits: number; detail: { missing?: unknown[]; mismatched?: unknown[]; orphans?: Record<string, unknown>[] } };
const ngn = (n: number | string) => `₦${Math.round(Number(n)).toLocaleString('en-NG')}`;
const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const healthy = (r: Run) => r.missing_ledger === 0 && r.mismatched === 0 && r.orphaned_debits === 0 && Number(r.contributions_total) === Number(r.ledger_total);

export default function ReconciliationPage() {
    const { showToast } = useToast();
    const q = useCachedQuery<{ rows: Run[]; available: boolean }>('coop:recon', async () => {
        const res = await fetch('/api/admin/cooperatives/reconciliation', { cache: 'no-store' });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'Could not load reconciliation runs.');
        return { rows: json.data ?? [], available: json.available !== false };
    }, { ttl: 30_000 });
    const [busy, setBusy] = useState(false);
    const rows = q.data?.rows ?? [];
    const latest = rows[0];

    const run = async () => {
        setBusy(true);
        try {
            const res = await fetch('/api/admin/cooperatives/reconciliation', { method: 'POST' });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error ?? 'Reconciliation failed.');
            notifySuccess(showToast, json.data?.ok ? 'Everything reconciles.' : 'Reconciliation found problems.');
            q.mutate();
        } catch (e) { notifyError(showToast, e, 'Reconciliation failed.'); } finally { setBusy(false); }
    };

    return (
        <div className="space-y-5">
            <div>
                <Breadcrumbs items={[{ label: 'Cooperatives', href: '/admin/cooperatives' }, { label: 'Reconciliation' }]} />
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h1 className="text-xl font-semibold tracking-tight text-brand-navy">Reconciliation</h1>
                        <p className="mt-1 max-w-xl text-sm text-slate-500">Checks that every cooperative payment has exactly one matching wallet debit, and that no wallet was debited for a cooperative without a payment being recorded. It runs every night and you can run it now. It never changes any payment.</p>
                    </div>
                    <button onClick={() => void run()} disabled={busy} className="rounded-lg bg-brand-primary px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:opacity-50">{busy ? 'Running…' : 'Run now'}</button>
                </div>
            </div>

            {q.loading ? <SkeletonRows rows={4} /> : q.data && !q.data.available ? (
                <Callout tone="amber" title="Not set up in this database yet" />
            ) : !latest ? (
                <Callout tone="blue" title="No runs yet">Press Run now to check the current state.</Callout>
            ) : (
                <>
                    {healthy(latest)
                        ? <Callout tone="blue" title="Everything reconciles">Last checked {when(latest.ran_at)}: {latest.contributions} payment{latest.contributions === 1 ? '' : 's'}, {ngn(latest.contributions_total)} in total, matching the wallet debits exactly.</Callout>
                        : <Callout tone="red" title="Cooperative payments do not reconcile">Last checked {when(latest.ran_at)}. Do not make manual balance changes until this is understood. Details are below.</Callout>}
                    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        {[
                            ['Payments recorded', `${latest.contributions}`, ngn(latest.contributions_total)],
                            ['Wallet debits', `${latest.ledger_debits}`, ngn(latest.ledger_total)],
                            ['Payments with no debit', `${latest.missing_ledger}`, 'recorded, never taken'],
                            ['Debits with no payment', `${latest.orphaned_debits}`, 'taken, never credited'],
                        ].map(([label, value, sub], i) => (
                            <div key={label} className="rounded-xl bg-white p-4 ring-1 ring-slate-200">
                                <p className="text-xs text-slate-500">{label}</p>
                                <p className={`mt-0.5 text-2xl font-semibold tabular-nums ${i >= 2 && value !== '0' ? 'text-red-600' : 'text-brand-navy'}`}>{value}</p>
                                <p className="text-xs text-slate-400">{sub}</p>
                            </div>
                        ))}
                    </div>
                    {(latest.detail.orphans?.length ?? 0) > 0 && (
                        <Panel title="Debits with no payment" description="Members were charged but nothing was recorded for them. Refund these.">
                            <ul className="divide-y divide-slate-100 text-sm">
                                {latest.detail.orphans!.map((o, i) => <li key={i} className="flex justify-between py-2"><span className="font-mono text-xs text-slate-500">{String(o.ledger_id)}</span><span className="font-medium tabular-nums text-red-600">{ngn(Number(o.amount))}</span></li>)}
                            </ul>
                        </Panel>
                    )}
                    <Panel title="Recent runs" padded={false}>
                        <table className="w-full text-sm">
                            <thead className="border-b border-slate-100 bg-slate-50/60"><tr><th className="px-4 py-2.5 text-left text-xs font-medium text-slate-500">When</th><th className="px-4 py-2.5 text-right text-xs font-medium text-slate-500">Payments</th><th className="px-4 py-2.5 text-right text-xs font-medium text-slate-500">Total</th><th className="px-4 py-2.5 text-left text-xs font-medium text-slate-500">Result</th></tr></thead>
                            <tbody className="divide-y divide-slate-100">
                                {rows.map((r) => (
                                    <tr key={r.id}><td className="px-4 py-3 text-slate-600">{when(r.ran_at)}</td><td className="px-4 py-3 text-right tabular-nums text-slate-600">{r.contributions}</td><td className="px-4 py-3 text-right tabular-nums text-brand-navy">{ngn(r.contributions_total)}</td><td className="px-4 py-3">{healthy(r) ? <StatusBadge tone="green">Reconciled</StatusBadge> : <StatusBadge tone="red">{r.missing_ledger + r.mismatched + r.orphaned_debits} problem(s)</StatusBadge>}</td></tr>
                                ))}
                            </tbody>
                        </table>
                    </Panel>
                </>
            )}
        </div>
    );
}

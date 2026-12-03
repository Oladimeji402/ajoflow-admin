'use client';

import React, { useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { notifyError, notifySuccess } from '@/lib/toast';
import { useCachedQuery } from '@/lib/hooks/useCachedQuery';
import { Breadcrumbs, Callout, Panel, SkeletonRows, StatusBadge } from '@/components/admin/cooperatives/parts';
import { cachedFetch } from '@/lib/cached-fetch';

type Row = { id: string; user_name: string; direction: 'credit' | 'debit'; amount: number | string; reason: string; requested_by: string; requested_by_name: string; status: 'pending' | 'approved' | 'rejected'; decided_by_name: string | null; decided_at: string | null; reference: string; created_at: string };
const ngn = (n: number | string) => `₦${Number(n).toLocaleString('en-NG')}`;
const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function WalletAdjustmentsPage() {
    const { showToast } = useToast();
    const q = useCachedQuery<{ me: string; rows: Row[]; available: boolean }>('wallet-adj', async () => {
        const res = await cachedFetch('/api/admin/wallet-adjustments');
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? 'Could not load adjustments.');
        return { me: json.data.me, rows: json.data.rows, available: json.available !== false };
    }, { ttl: 15_000 });
    const [busy, setBusy] = useState<string | null>(null);
    const pending = (q.data?.rows ?? []).filter((r) => r.status === 'pending');
    const history = (q.data?.rows ?? []).filter((r) => r.status !== 'pending');

    const decide = async (id: string, decision: 'approve' | 'reject') => {
        if (decision === 'approve' && !window.confirm('Approve this wallet adjustment? It is applied immediately and cannot be undone from here.')) return;
        setBusy(id);
        try {
            const res = await fetch(`/api/admin/wallet-adjustments/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }) });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error ?? 'That did not work.');
            notifySuccess(showToast, decision === 'approve' ? 'Approved and applied.' : 'Rejected.');
            q.mutate();
        } catch (e) { notifyError(showToast, e, 'That did not work.'); q.mutate(); } finally { setBusy(null); }
    };

    return (
        <div className="space-y-5">
            <div>
                <Breadcrumbs items={[{ label: 'Wallet adjustments' }]} />
                <h1 className="text-xl font-semibold tracking-tight text-brand-navy">Wallet adjustments</h1>
                <p className="mt-1 max-w-2xl text-sm text-slate-500">Credits and debits up to ₦50,000 apply straight away. Anything larger waits here for a second admin. Nothing above ₦1,000,000 is allowed in one adjustment. The person who asks cannot approve their own request.</p>
            </div>
            {q.loading ? <SkeletonRows rows={4} /> : q.data && !q.data.available ? <Callout tone="amber" title="Not set up in this database yet" /> : (
                <>
                    <Panel title={`Waiting for approval${pending.length ? ` (${pending.length})` : ''}`} padded={false}>
                        {pending.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-500">Nothing is waiting.</p> : (
                            <ul className="divide-y divide-slate-100">
                                {pending.map((r) => {
                                    const mine = r.requested_by === q.data!.me;
                                    return (
                                        <li key={r.id} className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
                                            <div className="min-w-0">
                                                <p className="text-sm font-semibold text-brand-navy">{r.direction === 'credit' ? 'Credit' : 'Debit'} {ngn(r.amount)} · {r.user_name}</p>
                                                <p className="mt-0.5 text-[13px] text-slate-600">{r.reason}</p>
                                                <p className="mt-1 text-xs text-slate-400">Requested by {mine ? 'you' : r.requested_by_name} · {when(r.created_at)} · {r.reference}</p>
                                            </div>
                                            {mine ? <span className="text-xs text-slate-400">Another admin must decide this.</span> : (
                                                <div className="flex shrink-0 gap-3">
                                                    <button disabled={busy !== null} onClick={() => void decide(r.id, 'approve')} className="rounded-lg bg-brand-primary px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-primary-hover disabled:opacity-50">Approve</button>
                                                    <button disabled={busy !== null} onClick={() => void decide(r.id, 'reject')} className="rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50">Reject</button>
                                                </div>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </Panel>
                    <Panel title="Recent adjustments" padded={false}>
                        {history.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-500">No adjustments yet.</p> : (
                            <table className="w-full text-sm">
                                <thead className="border-b border-slate-100 bg-slate-50/60"><tr>{['When', 'User', 'Adjustment', 'By', 'Status'].map((h) => <th key={h} className="px-4 py-2.5 text-left text-xs font-medium text-slate-500">{h}</th>)}</tr></thead>
                                <tbody className="divide-y divide-slate-100">
                                    {history.map((r) => (
                                        <tr key={r.id}>
                                            <td className="whitespace-nowrap px-4 py-3 text-slate-600">{when(r.created_at)}</td>
                                            <td className="px-4 py-3 text-brand-navy">{r.user_name}</td>
                                            <td className="px-4 py-3 tabular-nums text-brand-navy">{r.direction === 'credit' ? '+' : '−'}{ngn(r.amount)}<p className="max-w-xs truncate text-xs font-normal text-slate-400">{r.reason}</p></td>
                                            <td className="px-4 py-3 text-slate-600">{r.requested_by_name}{r.decided_by_name && r.decided_by_name !== r.requested_by_name ? <span className="block text-xs text-slate-400">approved by {r.decided_by_name}</span> : null}</td>
                                            <td className="px-4 py-3"><StatusBadge tone={r.status === 'approved' ? 'green' : 'slate'}>{r.status === 'approved' ? 'Applied' : 'Rejected'}</StatusBadge></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </Panel>
                </>
            )}
        </div>
    );
}

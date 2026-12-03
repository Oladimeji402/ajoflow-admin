'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import { Pagination } from '@/components/admin/Pagination';
import { useCachedQuery } from '@/lib/hooks/useCachedQuery';
import { Breadcrumbs, SkeletonRows, StatusBadge, Tabs } from '@/components/admin/cooperatives/parts';

const PAGE_SIZE = 10;
type Status = 'pending' | 'changes_requested' | 'active' | 'frozen' | 'rejected';
type Coop = {
    id: string; name: string; registration_no: string; state: string; status: Status | 'closed';
    created_at: string; member_count: number; recorded_total: number; document_count: number;
    creator: { name: string | null; email: string | null } | null;
};

const TABS: { key: Status; label: string }[] = [
    { key: 'pending', label: 'Awaiting verification' }, { key: 'changes_requested', label: 'Waiting for applicant' }, { key: 'active', label: 'Active' }, { key: 'frozen', label: 'Frozen' }, { key: 'rejected', label: 'Rejected' },
];
const TONE = { pending: 'amber', changes_requested: 'amber', active: 'green', frozen: 'red', rejected: 'slate', closed: 'slate' } as const;
const LABEL = { pending: 'Awaiting verification', changes_requested: 'Waiting for applicant', active: 'Active', frozen: 'Frozen', rejected: 'Rejected', closed: 'Closed' } as const;
const ngn = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;
const th = 'whitespace-nowrap px-4 py-2.5 text-left text-xs font-medium text-slate-500';
const td = 'px-4 py-3 align-middle';

async function load(): Promise<{ rows: Coop[]; available: boolean }> {
    const res = await fetch('/api/admin/cooperatives', { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? 'Could not load cooperatives.');
    return { rows: json.data ?? [], available: json.available !== false };
}

function Inner() {
    const pathname = usePathname();
    const router = useRouter();
    const sp = useSearchParams();
    const tab = (TABS.find((t) => t.key === sp.get('status'))?.key ?? 'pending') as Status;
    const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
    const q = sp.get('q') ?? '';

    const setParams = useCallback((patch: Record<string, string | null>) => {
        const next = new URLSearchParams(sp.toString());
        for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') next.delete(k); else next.set(k, v); }
        router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    }, [sp, router, pathname]);

    const [qInput, setQInput] = useState(q);
    useEffect(() => { setQInput(q); }, [q]);
    useEffect(() => {
        if (qInput === q) return;
        const t = setTimeout(() => setParams({ q: qInput, page: null }), 300);
        return () => clearTimeout(t);
    }, [qInput, q, setParams]);

    const list = useCachedQuery('coop:list', load);
    const rows = useMemo(() => list.data?.rows ?? [], [list.data]);

    const filtered = useMemo(() => {
        const needle = q.trim().toLowerCase();
        return rows.filter((r) => r.status === tab && (!needle || `${r.name} ${r.registration_no} ${r.creator?.name ?? ''}`.toLowerCase().includes(needle)));
    }, [rows, tab, q]);
    const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const count = (s: string) => rows.filter((r) => r.status === s).length;

    return (
        <div className="space-y-5">
            <div>
                <Breadcrumbs items={[{ label: 'Cooperatives' }]} />
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h1 className="text-xl font-semibold tracking-tight text-brand-navy">Cooperatives</h1>
                        <p className="mt-1 text-sm text-slate-500">Review registrations, then manage live cooperatives.</p>
                    </div>
                    <Link href="/admin/cooperatives/reconciliation" className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-brand-navy hover:bg-slate-50">Reconciliation</Link>
                </div>
            </div>

            {list.data && !list.data.available && <p className="border-l-2 border-amber-400 pl-3 text-sm text-slate-600">The cooperatives tables are not set up in this database yet.</p>}

            <Tabs tabs={TABS.map((t) => ({ key: t.key, label: t.label, count: list.data ? count(t.key) : undefined }))} active={tab} onChange={(k) => setParams({ status: k === 'pending' ? null : k, page: null })} />

            <div className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
                <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
                    <label className="relative w-full sm:max-w-xs">
                        <span className="sr-only">Search cooperatives</span>
                        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search name, registration no. or applicant" className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm placeholder:text-slate-400 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/15" />
                    </label>
                    {list.fetching && list.data && <span className="text-xs text-slate-400" aria-live="polite">Updating…</span>}
                </div>
                <div className="overflow-x-auto">
                    {list.loading ? <SkeletonRows /> : list.error ? <p className="px-4 py-10 text-center text-sm text-red-600">{list.error}</p> : (
                        <table className="w-full min-w-[720px] text-sm">
                            <thead className="border-b border-slate-100 bg-slate-50/60"><tr><th className={th}>Cooperative</th><th className={th}>Applicant</th><th className={th}>Submitted</th><th className={th}>Documents</th>{tab !== 'pending' && tab !== 'rejected' && <><th className={`${th} text-right`}>Members</th><th className={`${th} text-right`}>Paid in</th></>}<th className={th}>Status</th></tr></thead>
                            <tbody className="divide-y divide-slate-100">
                                {paged.length === 0 ? (
                                    <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-slate-500">{q ? 'No cooperatives match your search.' : 'Nothing here.'}</td></tr>
                                ) : paged.map((c) => (
                                    <tr key={c.id} className="group hover:bg-slate-50/60">
                                        <td className={td}>
                                            <Link href={`/admin/cooperatives/${c.id}`} className="font-medium text-brand-navy group-hover:text-brand-primary">{c.name}</Link>
                                            <p className="text-xs text-slate-400">{c.registration_no} · {c.state}</p>
                                        </td>
                                        <td className={`${td} text-slate-600`}>{c.creator?.name ?? '—'}</td>
                                        <td className={`${td} whitespace-nowrap text-slate-600`}>{new Date(c.created_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}</td>
                                        <td className={td}><span className={c.document_count >= 2 ? 'text-slate-600' : 'font-medium text-amber-600'}>{c.document_count} of 2</span></td>
                                        {tab !== 'pending' && tab !== 'rejected' && <><td className={`${td} text-right tabular-nums text-slate-600`}>{c.member_count}</td><td className={`${td} text-right tabular-nums text-brand-navy`}>{ngn(c.recorded_total)}</td></>}
                                        <td className={td}><StatusBadge tone={TONE[c.status]}>{LABEL[c.status]}</StatusBadge></td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                </div>
                <div className="border-t border-slate-100 px-4 py-3">
                    <Pagination page={page} total={filtered.length} pageSize={PAGE_SIZE} onPageChange={(n) => setParams({ page: String(n) })} />
                </div>
            </div>
        </div>
    );
}

export default function CooperativesAdminPage() {
    return <Suspense fallback={<SkeletonRows />}><Inner /></Suspense>;
}

'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ExternalLink, FileText, MoreHorizontal, Search, X } from 'lucide-react';
import { useToast } from '@/components/ui/Toast';
import { notifyError, notifySuccess } from '@/lib/toast';
import { Pagination } from '@/components/admin/Pagination';
import { useCachedQuery, invalidateCoopCache } from '@/lib/hooks/useCachedQuery';
import { Breadcrumbs, Callout, Fields, Panel, SkeletonRows, StatusBadge, Tabs } from '@/components/admin/cooperatives/parts';

const PAGE_SIZE = 10;

type Doc = { id: string; kind: 'certificate' | 'bye_laws'; mime: string; size_bytes: number; sha256: string; created_at: string; url: string | null };
type Detail = {
    group: {
        id: string; name: string; registration_no: string; state: string; status: 'pending' | 'active' | 'frozen' | 'closed' | 'rejected' | 'changes_requested';
        rejection_reason: string | null; review_note?: string | null; plan_name: string; plan_amount: number | string; plan_frequency: string; due_day: string;
        bank_name: string | null; bank_account_no: string | null; bank_account_name: string | null; created_at: string; verified_at: string | null;
    };
    creator: { name: string | null; email: string | null; phone: string | null; created_at: string; status: string } | null;
    documents: Doc[];
    counts: { activeMembers: number; pendingMembers: number; totalMembers: number; payments: number; paidIn: number; activity: number };
    accountNameMatch: { score: number; level: 'good' | 'partial' | 'poor' | 'unknown' };
    possibleDuplicates: { id: string; name: string; status: string; reason: string }[];
};
type Page<T> = { page: number; pageSize: number; total: number; rows: T[] };
type MemberRow = { user_id: string; display_name: string; member_no: string | null; role: string; status: string; joined_at: string | null; paid_in: number; payments: number; last_paid: string | null };
type PaymentRow = { id: string; member_name: string; member_no: string | null; amount: number | string; period_label: string; reference: string; created_at: string };
type NoteRow = { id: string; admin_name: string; note: string; created_at: string };
type ActivityRow = { id: string; admin_name: string; action: string; metadata: Record<string, unknown> | null; created_at: string };

const ngn = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;
const dt = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const d = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });
const STATUS = {
    pending: { tone: 'amber', label: 'Awaiting verification' }, active: { tone: 'green', label: 'Active' }, frozen: { tone: 'red', label: 'Frozen' },
    rejected: { tone: 'slate', label: 'Rejected' }, closed: { tone: 'slate', label: 'Closed' }, changes_requested: { tone: 'amber', label: 'Waiting for applicant' },
} as const;
const ROLE = { member: 'Member', admin: 'Admin', co_admin: 'Co-admin', fin_officer: 'Financial officer', auditor: 'Auditor' } as Record<string, string>;
const ACTION = { cooperative_verify: 'Verified', cooperative_reject: 'Rejected', cooperative_freeze: 'Frozen', cooperative_unfreeze: 'Unfrozen' } as Record<string, string>;
const TEMPLATES: [string, string][] = [
    ['Certificate unreadable', 'The registration certificate is not readable. Please upload a clear photo or PDF.'],
    ['Registration number mismatch', 'The registration number on the certificate does not match the number you entered.'],
    ['Name mismatch', 'The name on the certificate does not match the cooperative name you entered.'],
    ['Bye-laws missing', 'The bye-laws are missing or incomplete. Please upload the full signed bye-laws.'],
    ['Account not in cooperative name', 'The bank account is not in the cooperative\'s name. Please use the cooperative\'s own account.'],
    ['Could not confirm registration', 'We could not confirm this registration with the Registrar.'],
];
const CHANGE_TEMPLATES: [string, string][] = [
    ['Certificate unreadable', 'The registration certificate is not readable. Please upload a clear photo or PDF.'],
    ['Wrong or missing page', 'The bye-laws are incomplete. Please upload every page, signed.'],
    ['Number does not match', 'The registration number on the certificate does not match the number you entered. Upload the correct certificate, or register again with the right number.'],
];
const DOC_LABEL = { certificate: 'Registration certificate', bye_laws: 'Bye-laws' } as const;
const CHECKS = [
    ['certificateMatches', 'The certificate shows this cooperative name and registration number'],
    ['registrarConfirmed', 'I confirmed the registration with the Registrar or state ministry'],
    ['byeLawsReviewed', 'I reviewed the bye-laws'],
    ['accountNameMatches', 'The bank account name is the cooperative, not a person'],
] as const;
type CheckKey = (typeof CHECKS)[number][0];

async function getJson<T>(url: string): Promise<T> {
    const res = await fetch(url, { cache: 'no-store' });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? 'Could not load this data.');
    return json.data as T;
}

const btn = 'inline-flex items-center justify-center rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50';
const btnPrimary = `${btn} bg-brand-primary text-white hover:bg-brand-primary-hover`;
const btnOutline = `${btn} border border-slate-300 bg-white text-brand-navy hover:bg-slate-50`;
const btnDanger = `${btn} border border-red-200 bg-white text-red-600 hover:bg-red-50`;

function Modal({ title, description, onClose, children }: { title: string; description?: string; onClose: () => void; children: React.ReactNode }) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);
    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 px-4" role="dialog" aria-modal="true" aria-label={title} onMouseDown={onClose}>
            <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
                <h3 className="text-base font-semibold text-brand-navy">{title}</h3>
                {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
                <div className="mt-4">{children}</div>
            </div>
        </div>
    );
}

/** Small table scaffold: toolbar on top, table, pagination UNDER the table (as in IBM Carbon / Polaris index tables). */
function TableShell({ toolbar, children, footer }: { toolbar?: React.ReactNode; children: React.ReactNode; footer: React.ReactNode }) {
    return (
        <div className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
            {toolbar && <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">{toolbar}</div>}
            <div className="overflow-x-auto">{children}</div>
            <div className="border-t border-slate-100 px-4 py-3">{footer}</div>
        </div>
    );
}
const th = 'whitespace-nowrap px-4 py-2.5 text-left text-xs font-medium text-slate-500';
const td = 'px-4 py-3 align-middle';

function Inner() {
    const { id } = useParams<{ id: string }>();
    const pathname = usePathname();
    const router = useRouter();
    const sp = useSearchParams();
    const { showToast } = useToast();

    const tab = sp.get('tab') ?? 'overview';
    const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
    const q = sp.get('q') ?? '';
    const fStatus = sp.get('status') ?? '';
    const fRole = sp.get('role') ?? '';

    /** Update the URL (tab, page, search, filters) without scrolling or a full navigation. */
    const setParams = useCallback((patch: Record<string, string | null>) => {
        const next = new URLSearchParams(sp.toString());
        for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') next.delete(k); else next.set(k, v); }
        router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    }, [sp, router, pathname]);

    const [qInput, setQInput] = useState(q);
    useEffect(() => { setQInput(q); }, [q]);
    useEffect(() => {
        if (qInput === q) return;
        const t = setTimeout(() => setParams({ q: qInput, page: null }), 350);
        return () => clearTimeout(t);
    }, [qInput, q, setParams]);

    const detail = useCachedQuery<Detail>(`coop:${id}:detail`, () => getJson(`/api/admin/cooperatives/${id}`), { ttl: 5 * 60_000 });
    const listKey = (name: string) => `coop:${id}:${name}:${page}:${q}:${fStatus}:${fRole}`;
    const qs = `page=${page}&q=${encodeURIComponent(q)}&status=${fStatus}&role=${fRole}`;
    const members = useCachedQuery<Page<MemberRow>>(tab === 'members' ? listKey('members') : null, () => getJson(`/api/admin/cooperatives/${id}/members?${qs}`));
    const payments = useCachedQuery<Page<PaymentRow>>(tab === 'payments' ? listKey('payments') : null, () => getJson(`/api/admin/cooperatives/${id}/payments?${qs}`));
    const notes = useCachedQuery<Page<NoteRow>>(tab === 'notes' ? listKey('notes') : null, () => getJson(`/api/admin/cooperatives/${id}/notes?page=${page}`));
    const [noteText, setNoteText] = useState('');
    const activity = useCachedQuery<Page<ActivityRow>>(tab === 'activity' ? listKey('activity') : null, () => getJson(`/api/admin/cooperatives/${id}/activity?${qs}`));

    const [busy, setBusy] = useState(false);
    const [dialog, setDialog] = useState<null | 'verify' | 'reject' | 'changes' | 'freeze' | 'unfreeze'>(null);
    const [menu, setMenu] = useState(false);
    const [checks, setChecks] = useState<Record<CheckKey, boolean>>({ certificateMatches: false, registrarConfirmed: false, byeLawsReviewed: false, accountNameMatches: false });
    const [reason, setReason] = useState('');
    const [zoom, setZoom] = useState<string | null>(null);

    const act = async (body: unknown, done: string) => {
        setBusy(true);
        try {
            const res = await fetch(`/api/admin/cooperatives/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            const json = await res.json();
            if (!res.ok) throw new Error(json.error ?? 'Action failed.');
            notifySuccess(showToast, done);
            setDialog(null); setReason(''); setChecks({ certificateMatches: false, registrarConfirmed: false, byeLawsReviewed: false, accountNameMatches: false });
            invalidateCoopCache();   // detail, lists and the cooperatives index all changed
            detail.mutate();
        } catch (e) {
            notifyError(showToast, e, 'Action failed.');
        } finally { setBusy(false); }
    };

    const g = detail.data?.group;
    const c = detail.data?.counts;
    const docs = detail.data?.documents ?? [];
    const hasBoth = docs.some((x) => x.kind === 'certificate') && docs.some((x) => x.kind === 'bye_laws');
    const allChecked = CHECKS.every(([k]) => checks[k]);

    const tabs = useMemo(() => [
        { key: 'overview', label: 'Overview' },
        { key: 'documents', label: 'Documents', count: docs.length },
        { key: 'members', label: 'Members', count: c?.totalMembers },
        { key: 'payments', label: 'Payments', count: c?.payments },
        { key: 'activity', label: 'Activity', count: c?.activity },
        { key: 'notes', label: 'Notes' },
    ], [docs.length, c]);

    if (detail.loading) return <div className="space-y-4" aria-busy="true"><div className="h-5 w-64 animate-pulse rounded bg-slate-200" /><div className="h-8 w-96 animate-pulse rounded bg-slate-200" /><SkeletonRows rows={8} /></div>;
    if (!detail.data || !g) return (
        <div className="py-16 text-center">
            <p className="text-sm font-medium text-brand-navy">{detail.error || 'Cooperative not found'}</p>
            <Link href="/admin/cooperatives" className="mt-2 inline-block text-sm font-semibold text-brand-primary">Back to cooperatives</Link>
        </div>
    );
    const st = STATUS[g.status];
    const match = detail.data.accountNameMatch;

    const filterBar = (placeholder: string, extra?: React.ReactNode) => (
        <>
            <label className="relative min-w-[200px] flex-1 sm:max-w-xs">
                <span className="sr-only">Search</span>
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder={placeholder} className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm placeholder:text-slate-400 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/15" />
            </label>
            {extra}
            {(q || fStatus || fRole) && <button onClick={() => { setQInput(''); setParams({ q: null, status: null, role: null, page: null }); }} className="text-[13px] font-medium text-slate-500 hover:text-brand-navy">Clear</button>}
        </>
    );
    const select = (label: string, value: string, key: string, options: [string, string][]) => (
        <select aria-label={label} value={value} onChange={(e) => setParams({ [key]: e.target.value, page: null })} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-brand-navy">
            <option value="">{label}</option>
            {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
    );
    const pager = (p?: Page<unknown>) => <Pagination page={p?.page ?? page} total={p?.total ?? 0} pageSize={PAGE_SIZE} onPageChange={(n) => setParams({ page: String(n) })} disabled={!p} />;
    const dim = (placeholder: boolean) => (placeholder ? 'opacity-60 transition-opacity' : '');
    const emptyRow = (cols: number, text: string) => <tr><td colSpan={cols} className="px-4 py-12 text-center text-sm text-slate-500">{text}</td></tr>;

    return (
        <div className="space-y-5">
            {/* ---------- Header ---------- */}
            <div>
                <Breadcrumbs items={[{ label: 'Cooperatives', href: '/admin/cooperatives' }, { label: st.label, href: `/admin/cooperatives?status=${g.status}` }, { label: g.name }]} />
                <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-3">
                            <h1 className="text-xl font-semibold tracking-tight text-brand-navy">{g.name}</h1>
                            <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                        </div>
                        <p className="mt-1 text-[13px] text-slate-500">Reg. no. {g.registration_no} · {g.state} · submitted {d(g.created_at)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                        {g.status === 'pending' && (
                            <>
                                <button className={btnDanger} onClick={() => setDialog('reject')}>Reject</button>
                                <button className={btnOutline} onClick={() => setDialog('changes')}>Request changes</button>
                                <button className={btnPrimary} onClick={() => setDialog('verify')} disabled={!hasBoth} title={hasBoth ? undefined : 'Both documents are required before this can be verified'}>Verify</button>
                            </>
                        )}
                        {g.status === 'changes_requested' && <button className={btnDanger} onClick={() => setDialog('reject')}>Reject</button>}
                        {g.status === 'frozen' && <button className={btnPrimary} onClick={() => setDialog('unfreeze')}>Unfreeze</button>}
                        {g.status === 'active' && (
                            <div className="relative">
                                <button className={btnOutline} onClick={() => setMenu((v) => !v)} aria-haspopup="menu" aria-expanded={menu}><MoreHorizontal size={16} /><span className="ml-1.5">Actions</span></button>
                                {menu && (
                                    <div role="menu" className="absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-lg bg-white py-1 shadow-lg ring-1 ring-slate-200" onMouseLeave={() => setMenu(false)}>
                                        <button role="menuitem" className="block w-full px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50" onClick={() => { setMenu(false); setDialog('freeze'); }}>Freeze cooperative</button>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            <Tabs tabs={tabs} active={tab} onChange={(k) => setParams({ tab: k === 'overview' ? null : k, page: null, q: null, status: null, role: null })} />

            {/* ---------- Overview ---------- */}
            {tab === 'overview' && (
                <div id="panel-overview" role="tabpanel" aria-labelledby="tab-overview" className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                    <div className="space-y-5">
                        {g.status === 'pending' && (
                            <Callout tone="amber" title="Needs your review" action={<button className={btnOutline} onClick={() => setParams({ tab: 'documents' })}>Open documents</button>}>
                                {hasBoth ? 'Check the documents against the details below, then verify or reject.' : 'This application has no complete set of documents. Reject it so the applicant can resubmit.'}
                            </Callout>
                        )}
                        {g.status === 'rejected' && g.rejection_reason && <Callout tone="red" title="Rejected">{g.rejection_reason}</Callout>}
                        {g.status === 'changes_requested' && <Callout tone="amber" title="Waiting for the applicant">{g.review_note ?? 'Changes were requested.'} It returns to your queue when they resubmit.</Callout>}
                        {detail.data.possibleDuplicates.length > 0 && (
                            <Callout tone="red" title="Possible duplicate">
                                {detail.data.possibleDuplicates.map((x) => <span key={`${x.id}-${x.reason}`} className="block"><Link href={`/admin/cooperatives/${x.id}`} className="font-medium text-brand-primary hover:underline">{x.name}</Link> · {x.reason} · {x.status}</span>)}
                            </Callout>
                        )}
                        <Panel title="Registration">
                            <Fields items={[
                                { label: 'Registered name', value: g.name }, { label: 'Registration number', value: g.registration_no },
                                { label: 'State', value: g.state }, { label: 'Submitted', value: dt(g.created_at) },
                                ...(g.verified_at ? [{ label: 'Verified', value: dt(g.verified_at) }] : []),
                            ]} />
                        </Panel>
                        <Panel title="Bank account" description="Looked up from the bank when the applicant entered the number.">
                            <Fields items={[
                                { label: 'Bank', value: g.bank_name ?? '–' }, { label: 'Account number', value: <span className="tabular-nums">{g.bank_account_no ?? '–'}</span> },
                                { label: 'Account name', value: g.bank_account_name ?? '–' },
                                { label: 'Matches cooperative name', value: <span className={match.level === 'good' ? 'text-emerald-700' : match.level === 'partial' ? 'text-amber-600' : match.level === 'poor' ? 'text-red-600' : 'text-slate-500'}>{match.level === 'unknown' ? 'Unknown' : `${match.level === 'good' ? 'Likely' : match.level === 'partial' ? 'Partly' : 'Unlikely'} (${match.score}%)`}</span> },
                            ]} />
                            <p className="mt-3 text-xs text-slate-400">The match is a rough comparison to help you. It is not proof.</p>
                        </Panel>
                        <Panel title="Contribution plan">
                            <Fields cols={3} items={[{ label: 'Plan', value: g.plan_name }, { label: 'Amount', value: `${ngn(Number(g.plan_amount))} ${g.plan_frequency.toLowerCase()}` }, { label: 'Due', value: g.due_day }]} />
                        </Panel>
                    </div>

                    {/* Secondary column: status and summary (Stripe / Polaris pattern) */}
                    <aside className="space-y-5">
                        <Panel title="Summary">
                            <Fields cols={1} items={[
                                { label: 'Status', value: <StatusBadge tone={st.tone}>{st.label}</StatusBadge> },
                                { label: 'Members', value: <>{c!.activeMembers.toLocaleString('en-NG')} active{c!.pendingMembers > 0 && <span className="text-amber-600"> · {c!.pendingMembers} waiting</span>}</> },
                                { label: 'Paid in', value: <span className="tabular-nums">{ngn(c!.paidIn)}</span> },
                                { label: 'Payments', value: c!.payments.toLocaleString('en-NG') },
                                { label: 'Documents', value: <span className={docs.length >= 2 ? '' : 'text-amber-600'}>{docs.length} of 2</span> },
                            ]} />
                        </Panel>
                        <Panel title="Submitted by">
                            {detail.data.creator ? (
                                <Fields cols={1} items={[
                                    { label: 'Name', value: detail.data.creator.name ?? '–' }, { label: 'Email', value: detail.data.creator.email ?? '–' },
                                    { label: 'Phone', value: detail.data.creator.phone ?? '–' },
                                    { label: 'AjoFlow account', value: `${detail.data.creator.status} · since ${d(detail.data.creator.created_at)}` },
                                ]} />
                            ) : <p className="text-sm text-slate-500">Unknown.</p>}
                        </Panel>
                    </aside>
                </div>
            )}

            {/* ---------- Documents ---------- */}
            {tab === 'documents' && (
                <div id="panel-documents" role="tabpanel" aria-labelledby="tab-documents" className="space-y-4">
                    {docs.length === 0 && <Callout tone="amber" title="No documents were uploaded">This application predates document uploads. Reject it so the applicant can resubmit with documents.</Callout>}
                    <div className="grid gap-5 md:grid-cols-2">
                        {(['certificate', 'bye_laws'] as const).map((kind) => {
                            const doc = docs.find((x) => x.kind === kind);
                            return (
                                <Panel key={kind} title={DOC_LABEL[kind]} actions={doc?.url ? <a href={doc.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-primary hover:underline">Open <ExternalLink size={13} /></a> : undefined} padded={false}>
                                    {!doc ? <p className="m-5 rounded-lg border border-dashed border-amber-300 py-16 text-center text-sm text-amber-700">Missing</p> : (
                                        <>
                                            {doc.mime.startsWith('image/') && doc.url ? (
                                                <button type="button" onClick={() => setZoom(doc.url)} className="block w-full bg-slate-50 hover:bg-slate-100" aria-label={`Enlarge ${DOC_LABEL[kind]}`}>
                                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                                    <img src={doc.url} alt={DOC_LABEL[kind]} className="h-72 w-full object-contain" />
                                                </button>
                                            ) : (
                                                <a href={doc.url ?? '#'} target="_blank" rel="noopener noreferrer" className="flex h-72 flex-col items-center justify-center gap-2 bg-slate-50 hover:bg-slate-100">
                                                    <FileText size={32} className="text-slate-400" /><span className="text-sm font-semibold text-brand-primary">Open PDF in a new tab</span>
                                                </a>
                                            )}
                                            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 border-t border-slate-100 p-4 text-xs">
                                                <div><dt className="text-slate-500">Type</dt><dd className="font-medium text-brand-navy">{doc.mime}</dd></div>
                                                <div><dt className="text-slate-500">Size</dt><dd className="font-medium text-brand-navy">{(doc.size_bytes / 1024).toFixed(0)} KB</dd></div>
                                                <div><dt className="text-slate-500">Uploaded</dt><dd className="font-medium text-brand-navy">{dt(doc.created_at)}</dd></div>
                                                <div><dt className="text-slate-500">Fingerprint</dt><dd className="truncate font-mono text-brand-navy" title={doc.sha256}>{doc.sha256.slice(0, 12)}…</dd></div>
                                            </dl>
                                        </>
                                    )}
                                </Panel>
                            );
                        })}
                    </div>
                    <p className="text-xs text-slate-400">Files are private. These links work for 30 minutes.</p>
                </div>
            )}

            {/* ---------- Members ---------- */}
            {tab === 'members' && (
                <div id="panel-members" role="tabpanel" aria-labelledby="tab-members">
                    <TableShell
                        toolbar={filterBar('Search name or member no.', <>{select('All statuses', fStatus, 'status', [['active', 'Active'], ['pending', 'Pending'], ['suspended', 'Suspended'], ['exited', 'Left / declined']])}{select('All roles', fRole, 'role', Object.entries(ROLE))}</>)}
                        footer={pager(members.data)}
                    >
                        {members.loading ? <SkeletonRows /> : members.error ? <p className="px-4 py-10 text-center text-sm text-red-600">{members.error}</p> : (
                            <table className={`w-full min-w-[720px] text-sm ${dim(members.placeholder)}`}>
                                <thead className="border-b border-slate-100 bg-slate-50/60"><tr><th className={th}>Member</th><th className={th}>Role</th><th className={th}>Status</th><th className={th}>Joined</th><th className={`${th} text-right`}>Payments</th><th className={`${th} text-right`}>Paid in</th><th className={th}>Last payment</th></tr></thead>
                                <tbody className="divide-y divide-slate-100">
                                    {(members.data?.rows ?? []).length === 0 ? emptyRow(7, q || fStatus || fRole ? 'No members match these filters.' : 'No members yet.') :
                                        members.data!.rows.map((m) => (
                                            <tr key={m.user_id} className="hover:bg-slate-50/60">
                                                <td className={td}><p className="font-medium text-brand-navy">{m.display_name}</p><p className="text-xs text-slate-400">{m.member_no ?? '—'}</p></td>
                                                <td className={`${td} text-slate-600`}>{ROLE[m.role] ?? m.role}</td>
                                                <td className={td}><StatusBadge tone={m.status === 'active' ? 'green' : m.status === 'pending' ? 'amber' : 'slate'}>{m.status === 'exited' ? 'Left / declined' : m.status[0].toUpperCase() + m.status.slice(1)}</StatusBadge></td>
                                                <td className={`${td} text-slate-600`}>{m.joined_at ? d(m.joined_at) : '—'}</td>
                                                <td className={`${td} text-right tabular-nums text-slate-600`}>{m.payments}</td>
                                                <td className={`${td} text-right font-medium tabular-nums text-brand-navy`}>{ngn(m.paid_in)}</td>
                                                <td className={`${td} text-slate-600`}>{m.last_paid ? d(m.last_paid) : '—'}</td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        )}
                    </TableShell>
                </div>
            )}

            {/* ---------- Payments ---------- */}
            {tab === 'payments' && (
                <div id="panel-payments" role="tabpanel" aria-labelledby="tab-payments">
                    <TableShell toolbar={filterBar('Search member, reference or period')} footer={pager(payments.data)}>
                        {payments.loading ? <SkeletonRows /> : payments.error ? <p className="px-4 py-10 text-center text-sm text-red-600">{payments.error}</p> : (
                            <table className={`w-full min-w-[640px] text-sm ${dim(payments.placeholder)}`}>
                                <thead className="border-b border-slate-100 bg-slate-50/60"><tr><th className={th}>Date</th><th className={th}>Member</th><th className={th}>Period</th><th className={th}>Reference</th><th className={`${th} text-right`}>Amount</th></tr></thead>
                                <tbody className="divide-y divide-slate-100">
                                    {(payments.data?.rows ?? []).length === 0 ? emptyRow(5, q ? 'No payments match this search.' : 'No payments yet.') :
                                        payments.data!.rows.map((p) => (
                                            <tr key={p.id} className="hover:bg-slate-50/60">
                                                <td className={`${td} whitespace-nowrap text-slate-600`}>{dt(p.created_at)}</td>
                                                <td className={td}><p className="font-medium text-brand-navy">{p.member_name}</p><p className="text-xs text-slate-400">{p.member_no ?? '—'}</p></td>
                                                <td className={`${td} text-slate-600`}>{p.period_label}</td>
                                                <td className={`${td} font-mono text-xs text-slate-500`}>{p.reference}</td>
                                                <td className={`${td} text-right font-medium tabular-nums text-brand-navy`}>{ngn(Number(p.amount))}</td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        )}
                    </TableShell>
                </div>
            )}

            {/* ---------- Activity ---------- */}
            {tab === 'activity' && (
                <div id="panel-activity" role="tabpanel" aria-labelledby="tab-activity">
                    <TableShell footer={pager(activity.data)}>
                        {activity.loading ? <SkeletonRows rows={4} /> : activity.error ? <p className="px-4 py-10 text-center text-sm text-red-600">{activity.error}</p> : (
                            <table className={`w-full min-w-[560px] text-sm ${dim(activity.placeholder)}`}>
                                <thead className="border-b border-slate-100 bg-slate-50/60"><tr><th className={th}>When</th><th className={th}>Action</th><th className={th}>By</th><th className={th}>Details</th></tr></thead>
                                <tbody className="divide-y divide-slate-100">
                                    {(activity.data?.rows ?? []).length === 0 ? emptyRow(4, 'No review actions yet.') :
                                        activity.data!.rows.map((a) => (
                                            <tr key={a.id} className="hover:bg-slate-50/60">
                                                <td className={`${td} whitespace-nowrap text-slate-600`}>{dt(a.created_at)}</td>
                                                <td className={`${td} font-medium text-brand-navy`}>{ACTION[a.action] ?? a.action}</td>
                                                <td className={`${td} text-slate-600`}>{a.admin_name}</td>
                                                <td className={`${td} text-slate-600`}>{typeof a.metadata?.reason === 'string' ? a.metadata.reason : '—'}</td>
                                            </tr>
                                        ))}
                                </tbody>
                            </table>
                        )}
                    </TableShell>
                </div>
            )}

            {/* ---------- Notes ---------- */}
            {tab === 'notes' && (
                <div id="panel-notes" role="tabpanel" aria-labelledby="tab-notes" className="space-y-4">
                    <Panel title="Add a note" description="Only staff see notes. They are never shown to the applicant or members.">
                        <textarea value={noteText} onChange={(e) => setNoteText(e.target.value)} rows={3} maxLength={2000} placeholder="e.g. Called the Registrar's office, certificate confirmed." className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm placeholder:text-slate-400 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/15" />
                        <div className="mt-3 flex justify-end">
                            <button className={btnPrimary} disabled={busy || !noteText.trim()} onClick={async () => {
                                setBusy(true);
                                try {
                                    const res = await fetch(`/api/admin/cooperatives/${id}/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: noteText.trim() }) });
                                    const json = await res.json();
                                    if (!res.ok) throw new Error(json.error ?? 'Could not save the note.');
                                    setNoteText(''); invalidateCoopCache(); notes.mutate(); notifySuccess(showToast, 'Note added.');
                                } catch (e) { notifyError(showToast, e, 'Could not save the note.'); } finally { setBusy(false); }
                            }}>Add note</button>
                        </div>
                    </Panel>
                    <TableShell footer={pager(notes.data)}>
                        {notes.loading ? <SkeletonRows rows={3} /> : (notes.data?.rows ?? []).length === 0 ? <p className="px-4 py-10 text-center text-sm text-slate-500">No notes yet.</p> : (
                            <ul className="divide-y divide-slate-100">
                                {notes.data!.rows.map((n) => (
                                    <li key={n.id} className="px-4 py-3.5">
                                        <p className="whitespace-pre-wrap text-sm text-brand-navy">{n.note}</p>
                                        <p className="mt-1 text-xs text-slate-400">{n.admin_name} · {dt(n.created_at)}</p>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </TableShell>
                </div>
            )}

            {/* ---------- Dialogs ---------- */}
            {dialog === 'verify' && (
                <Modal title="Verify this cooperative" description="Members will be able to join and pay. This is recorded in the audit log with your name." onClose={() => setDialog(null)}>
                    <ul className="space-y-3">
                        {CHECKS.map(([k, label]) => (
                            <li key={k}><label className="flex items-start gap-2.5 text-sm leading-snug text-slate-700"><input type="checkbox" className="mt-0.5" checked={checks[k]} onChange={(e) => setChecks((p) => ({ ...p, [k]: e.target.checked }))} /><span>{label}</span></label></li>
                        ))}
                    </ul>
                    <div className="mt-5 flex justify-end gap-2">
                        <button className={btnOutline} onClick={() => setDialog(null)}>Cancel</button>
                        <button className={btnPrimary} disabled={busy || !allChecked || !hasBoth} onClick={() => void act({ action: 'verify', checklist: { certificateMatches: true, registrarConfirmed: true, byeLawsReviewed: true, accountNameMatches: true } }, 'Cooperative verified.')}>{busy ? 'Working…' : 'Verify cooperative'}</button>
                    </div>
                </Modal>
            )}
            {dialog === 'reject' && (
                <Modal title="Reject this application" description="The applicant sees this reason and can register again with corrected documents." onClose={() => setDialog(null)}>
                    <select aria-label="Use a template" value="" onChange={(e) => { const t = TEMPLATES.find(([l]) => l === e.target.value); if (t) setReason(t[1]); }} className="mb-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-600">
                        <option value="">Start from a template…</option>
                        {TEMPLATES.map(([l]) => <option key={l} value={l}>{l}</option>)}
                    </select>
                    <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={4} maxLength={500} autoFocus placeholder="e.g. The registration number on the certificate does not match what you entered." className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm placeholder:text-slate-400 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/15" />
                    <p className="mt-1 text-xs text-slate-400">{reason.trim().length}/500 · at least 10 characters</p>
                    <div className="mt-5 flex justify-end gap-2">
                        <button className={btnOutline} onClick={() => setDialog(null)}>Cancel</button>
                        <button className={`${btn} bg-red-600 text-white hover:bg-red-700`} disabled={busy || reason.trim().length < 10} onClick={() => void act({ action: 'reject', reason: reason.trim() }, 'Application rejected.')}>{busy ? 'Working…' : 'Reject application'}</button>
                    </div>
                </Modal>
            )}
            {dialog === 'changes' && (
                <Modal title="Request changes" description="The applicant sees this note and can replace their documents without registering again." onClose={() => setDialog(null)}>
                    <select aria-label="Use a template" value="" onChange={(e) => { const t = CHANGE_TEMPLATES.find(([l]) => l === e.target.value); if (t) setReason(t[1]); }} className="mb-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-600">
                        <option value="">Start from a template…</option>
                        {CHANGE_TEMPLATES.map(([l]) => <option key={l} value={l}>{l}</option>)}
                    </select>
                    <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={4} maxLength={500} autoFocus placeholder="e.g. Please upload a clearer photo of the certificate." className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm placeholder:text-slate-400 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/15" />
                    <p className="mt-1 text-xs text-slate-400">{reason.trim().length}/500 · at least 10 characters</p>
                    <div className="mt-5 flex justify-end gap-2">
                        <button className={btnOutline} onClick={() => setDialog(null)}>Cancel</button>
                        <button className={`${btn} bg-brand-primary text-white hover:bg-brand-primary-hover`} disabled={busy || reason.trim().length < 10} onClick={() => void act({ action: 'request_changes', note: reason.trim() }, 'Changes requested.')}>{busy ? 'Working…' : 'Send request'}</button>
                    </div>
                </Modal>
            )}
            {(dialog === 'freeze' || dialog === 'unfreeze') && (
                <Modal title={dialog === 'freeze' ? 'Freeze this cooperative' : 'Unfreeze this cooperative'} description={dialog === 'freeze' ? 'All new payments into it stop. Use this for suspected fraud or a legal hold.' : 'Payments will resume.'} onClose={() => setDialog(null)}>
                    <div className="flex justify-end gap-2">
                        <button className={btnOutline} onClick={() => setDialog(null)}>Cancel</button>
                        <button className={dialog === 'freeze' ? `${btn} bg-red-600 text-white hover:bg-red-700` : btnPrimary} disabled={busy} onClick={() => void act({ action: dialog }, dialog === 'freeze' ? 'Cooperative frozen.' : 'Cooperative unfrozen.')}>{busy ? 'Working…' : dialog === 'freeze' ? 'Freeze' : 'Unfreeze'}</button>
                    </div>
                </Modal>
            )}
            {zoom && (
                <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 p-4" onClick={() => setZoom(null)} role="dialog" aria-modal="true" aria-label="Document preview">
                    <button className="absolute right-4 top-4 rounded-full bg-white/90 p-2 text-slate-700" aria-label="Close preview" onClick={() => setZoom(null)}><X size={18} /></button>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={zoom} alt="Document" className="max-h-full max-w-full rounded-lg bg-white object-contain" onClick={(e) => e.stopPropagation()} />
                </div>
            )}
        </div>
    );
}

export default function CooperativeReviewPage() {
    return <Suspense fallback={<div className="space-y-4"><div className="h-5 w-64 animate-pulse rounded bg-slate-200" /><div className="h-8 w-96 animate-pulse rounded bg-slate-200" /></div>}><Inner /></Suspense>;
}

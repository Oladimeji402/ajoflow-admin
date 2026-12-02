'use client';

import React, { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';

export type Crumb = { label: string; href?: string };

export function Breadcrumbs({ items }: { items: Crumb[] }) {
    return (
        <nav aria-label="Breadcrumb" className="mb-3">
            <ol className="flex flex-wrap items-center gap-1 text-[13px] text-slate-500">
                {items.map((c, i) => (
                    <li key={`${c.label}-${i}`} className="flex items-center gap-1">
                        {i > 0 && <ChevronRight size={13} className="text-slate-300" aria-hidden />}
                        {c.href && i < items.length - 1 ? (
                            <Link href={c.href} className="hover:text-brand-navy hover:underline">{c.label}</Link>
                        ) : (
                            <span aria-current={i === items.length - 1 ? 'page' : undefined} className={i === items.length - 1 ? 'max-w-[28ch] truncate font-medium text-slate-700 sm:max-w-none' : ''}>{c.label}</span>
                        )}
                    </li>
                ))}
            </ol>
        </nav>
    );
}

const TONES = {
    green: ['bg-emerald-500', 'text-emerald-700', 'bg-emerald-50'],
    amber: ['bg-amber-500', 'text-amber-700', 'bg-amber-50'],
    red: ['bg-red-500', 'text-red-700', 'bg-red-50'],
    slate: ['bg-slate-400', 'text-slate-600', 'bg-slate-100'],
    blue: ['bg-blue-500', 'text-blue-700', 'bg-blue-50'],
} as const;

/** Status as a dot plus a word. Quiet, readable at a glance in a table or a header. */
export function StatusBadge({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) {
    const [dot, text, bg] = TONES[tone];
    return (
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${text} ${bg}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
            {children}
        </span>
    );
}

export type TabDef = { key: string; label: string; count?: number };

/** Underlined tabs with counts. Keyboard accessible, scrolls sideways on narrow screens. */
export function Tabs({ tabs, active, onChange }: { tabs: TabDef[]; active: string; onChange: (key: string) => void }) {
    return (
        <div role="tablist" aria-label="Sections" className="-mx-1 flex gap-1 overflow-x-auto border-b border-slate-200 px-1">
            {tabs.map((t) => {
                const on = t.key === active;
                return (
                    <button
                        key={t.key}
                        role="tab"
                        id={`tab-${t.key}`}
                        aria-selected={on}
                        aria-controls={`panel-${t.key}`}
                        onClick={() => onChange(t.key)}
                        className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${on ? 'border-brand-primary text-brand-navy' : 'border-transparent text-slate-500 hover:text-brand-navy'}`}
                    >
                        {t.label}
                        {t.count !== undefined && (
                            <span className={`rounded-full px-1.5 py-px text-[11px] font-semibold tabular-nums ${on ? 'bg-brand-primary/10 text-brand-primary' : 'bg-slate-100 text-slate-500'}`}>{t.count.toLocaleString('en-NG')}</span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}

export function Panel({ title, description, actions, children, padded = true }: { title?: string; description?: string; actions?: ReactNode; children: ReactNode; padded?: boolean }) {
    return (
        <section className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
            {(title || actions) && (
                <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
                    <div className="min-w-0">
                        {title && <h2 className="text-sm font-semibold text-brand-navy">{title}</h2>}
                        {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
                    </div>
                    {actions}
                </header>
            )}
            <div className={padded ? 'p-5' : ''}>{children}</div>
        </section>
    );
}

/** Label above value, in a responsive grid. Keeps a long record compact instead of one tall list. */
export function Fields({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 1 | 2 | 3 }) {
    const grid = cols === 1 ? 'grid-cols-1' : cols === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2';
    return (
        <dl className={`grid gap-x-8 gap-y-4 ${grid}`}>
            {items.map((i) => (
                <div key={i.label} className="min-w-0">
                    <dt className="text-xs text-slate-500">{i.label}</dt>
                    <dd className="mt-0.5 break-words text-sm font-medium text-brand-navy">{i.value}</dd>
                </div>
            ))}
        </dl>
    );
}

export function Callout({ tone, title, children, action }: { tone: 'amber' | 'red' | 'blue'; title: string; children?: ReactNode; action?: ReactNode }) {
    const t = { amber: 'border-amber-300 bg-amber-50', red: 'border-red-300 bg-red-50', blue: 'border-blue-300 bg-blue-50' }[tone];
    return (
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border-l-4 px-4 py-3 ${t}`}>
            <div className="min-w-0">
                <p className="text-sm font-semibold text-brand-navy">{title}</p>
                {children && <div className="mt-0.5 text-[13px] text-slate-600">{children}</div>}
            </div>
            {action}
        </div>
    );
}

export function SkeletonRows({ rows = 6 }: { rows?: number }) {
    return (
        <div className="animate-pulse space-y-px" aria-busy="true" aria-label="Loading">
            {Array.from({ length: rows }).map((_, i) => <div key={i} className="h-11 bg-slate-100/70" />)}
        </div>
    );
}

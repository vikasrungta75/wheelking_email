import React, { createContext, useContext, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { addDays, CAT_COLORS } from '../lib/format';

export function Card({ title, right, children, className }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
	return (
		<section className={`card ${className || ''}`}>
			{(title || right) && <header className="card-h"><h3>{title}</h3><div>{right}</div></header>}
			{children}
		</section>
	);
}

export const Stat = ({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: string }) => (
	<div className={`stat ${tone || ''}`}><div className="stat-v">{value}</div><div className="stat-l">{label}</div>{sub && <div className="stat-s">{sub}</div>}</div>
);

export const Rag = ({ v }: { v?: string | null }) => <span className={`rag rag-${v || 'pending'}`}>{v || 'pending'}</span>;
export const Cat = ({ c, label }: { c: string; label?: string }) => <span className="cat" style={{ borderColor: CAT_COLORS[c] || '#999', color: CAT_COLORS[c] || '#555' }}>{label || c}</span>;
export const Loading = () => <div className="loading">Loading…</div>;
export const ErrorBox = ({ error }: { error: any }) => (error ? <div className="error">{String(error.message || error)}</div> : null);

/** The date range shared by every page: ?from=&to= in the address, defaulting to the 30 days up to the latest data. */
interface RangeCtx { from: string; to: string; set: (from: string, to: string) => void; latest: string }
const Ctx = createContext<RangeCtx | null>(null);
export function RangeProvider({ children }: { children: React.ReactNode }) {
	const [sp, setSp] = useSearchParams();
	const { data } = useQuery({ queryKey: ['status-latest'], queryFn: () => api('/api/data/status'), staleTime: 60_000 });
	const latest = (data?.counts?.newest || new Date().toISOString()).slice(0, 10);
	const to = sp.get('to') || latest;
	const from = sp.get('from') || addDays(to, -29);
	const value = useMemo(() => ({
		from, to, latest,
		set: (f: string, t: string) => { const p = new URLSearchParams(sp); p.set('from', f); p.set('to', t); setSp(p, { replace: true }); },
	}), [from, to, latest, sp, setSp]);
	return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useRange = () => useContext(Ctx)!;

export function RangeBar() {
	const r = useRange();
	const preset = (days: number) => r.set(addDays(r.latest, -(days - 1)), r.latest);
	return (
		<div className="range">
			{[1, 7, 30, 90].map((k) => <button key={k} className={`chip ${r.to === r.latest && r.from === addDays(r.latest, -(k - 1)) ? 'on' : ''}`} onClick={() => preset(k)}>{k === 1 ? 'Last day' : `${k} days`}</button>)}
			<input type="date" value={r.from} max={r.to} onChange={(e) => r.set(e.target.value, r.to)} />
			<span>to</span>
			<input type="date" value={r.to} min={r.from} onChange={(e) => r.set(r.from, e.target.value)} />
		</div>
	);
}

export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: React.ReactNode }[]; value: string; onChange: (k: string) => void }) {
	return <div className="tabs">{tabs.map((t) => <button key={t.key} className={value === t.key ? 'on' : ''} onClick={() => onChange(t.key)}>{t.label}</button>)}</div>;
}

export function useToggle(initial = false): [boolean, () => void] {
	const [v, setV] = useState(initial);
	return [v, () => setV((x) => !x)];
}

/** Table of report lines: the cells of each line as columns. */
export function CellsTable({ rows, max = 200 }: { rows: { entity_key?: string | null; cells: Record<string, string> }[]; max?: number }) {
	const cols = [...new Set(rows.slice(0, max).flatMap((r) => Object.keys(r.cells || {})))];
	if (!rows.length) return <div className="empty">No table lines</div>;
	return (
		<div className="table-wrap">
			<table className="tbl small">
				<thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
				<tbody>{rows.slice(0, max).map((r, i) => <tr key={i}>{cols.map((c) => <td key={c}>{r.cells?.[c] ?? ''}</td>)}</tr>)}</tbody>
			</table>
		</div>
	);
}

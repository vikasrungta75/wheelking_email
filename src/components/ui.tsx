import React from 'react';
import { LEVEL_COLORS, n } from '../lib/format';

/** Heading pattern: pink keyword, rest in ink. */
export const Title = ({ kw, rest, sub, eyebrow, small }: { kw: string; rest: string; sub?: React.ReactNode; eyebrow?: string; small?: boolean }) => (
	<div className={small ? 'title title-sm' : 'title'}>{eyebrow && !small && <div className="eyebrow">{eyebrow}</div>}<h1><span className="kw">{kw}</span> {rest}</h1>{sub && <p className="lede">{sub}</p>}</div>
);

export function Card({ title, right, children, tone, className }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; tone?: string; className?: string }) {
	return (
		<section className={`card ${tone || ''} ${className || ''}`}>
			{(title || right) && <header className="card-h"><h3>{title}</h3><div className="row" style={{ marginTop: 0 }}>{right}</div></header>}
			{children}
		</section>
	);
}

export const Level = ({ v }: { v: string }) => <span className={`lvl ${v}`}>{v}</span>;
export const Loading = () => <div className="loading">Loading…</div>;
export const ErrorBox = ({ error }: { error: any }) => (error ? <div className="error">{String(error.message || error)}</div> : null);
export const Empty = ({ children }: { children: React.ReactNode }) => <div className="empty">{children}</div>;

export function Tile({ label, value, accent, on, onClick, icon }: { label: string; value: number | string; accent: string; on?: boolean; onClick?: () => void; icon?: React.ReactNode }) {
	return (
		<button className={`tile ${on ? 'on' : ''} ${onClick ? '' : 'static'}`} style={{ ['--accent' as any]: accent }} onClick={onClick} disabled={!onClick}>
			{icon && <span className="tile-ico">{icon}</span>}
			<span className="tile-txt"><span className="v">{typeof value === 'number' ? n(value) : value}</span><span className="l">{label}</span></span>
		</button>
	);
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: React.ReactNode }[]; value: T; onChange: (k: T) => void }) {
	return <div className="tabs">{tabs.map((t) => <button key={t.key} className={value === t.key ? 'on' : ''} onClick={() => onChange(t.key)}>{t.label}</button>)}</div>;
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
	const pages = Math.max(1, Math.ceil(total / pageSize));
	if (total <= pageSize) return <div className="pager muted">{n(total)} in total</div>;
	return (
		<div className="pager">
			<span className="muted">{n((page - 1) * pageSize + 1)}–{n(Math.min(total, page * pageSize))} of {n(total)}</span>
			<button className="btn small" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
			<button className="btn small" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
		</div>
	);
}

/** Open issues per department, stacked by criticality. Click a row to filter. */
export function DeptStrip({ rows, selected, onSelect, keys = ['Critical', 'High', 'Medium', 'Low'], colors = LEVEL_COLORS }: { rows: any[]; selected?: string; onSelect?: (id: string) => void; keys?: string[]; colors?: Record<string, string> }) {
	const max = Math.max(1, ...rows.map((r) => r.total));
	if (!rows.length) return <Empty>Nothing in this view</Empty>;
	return (
		<div>
			<div className="strip">
				{rows.map((r) => {
					const id = r.id === 0 ? 'unassigned' : String(r.id);
					return (
						<div key={id} className={`strip-row ${selected === id ? 'on' : ''}`} onClick={() => onSelect?.(selected === id ? '' : id)} title={keys.map((k) => `${k}: ${r[k] || 0}`).join(' · ')}>
							<span style={{ color: r.id === 0 ? 'var(--pink)' : undefined }}>{r.name}</span>
							<div className="bar" style={{ width: `${Math.max(6, (r.total / max) * 100)}%` }}>{keys.map((k) => (r[k] ? <i key={k} style={{ width: `${(r[k] / r.total) * 100}%`, background: colors[k] }} /> : null))}</div>
							<b className="num">{r.total}</b>
						</div>
					);
				})}
			</div>
			<div className="legend">{keys.map((k) => <span key={k}><i style={{ background: colors[k] }} />{k.replace(/_/g, ' ')}</span>)}</div>
		</div>
	);
}

export function Sparkline({ values, width = 120, height = 26, color = '#4C80FF' }: { values: number[]; width?: number; height?: number; color?: string }) {
	if (!values.length) return null;
	const max = Math.max(1, ...values);
	const step = width / Math.max(1, values.length - 1);
	const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 3 - (v / max) * (height - 6)).toFixed(1)}`).join(' ');
	return (
		<svg width={width} height={height} style={{ display: 'block' }}>
			<polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
			{values.map((v, i) => <circle key={i} cx={i * step} cy={height - 3 - (v / max) * (height - 6)} r="1.6" fill={color}><title>{v}</title></circle>)}
		</svg>
	);
}

/** One simple monthly bar chart (Performance Matrix only). */
export function MonthBars({ data, labelOf }: { data: { month: string; issues: number; critHigh: number }[]; labelOf: (m: string) => string }) {
	const max = Math.max(1, ...data.map((d) => d.issues));
	const h = 160;
	return (
		<div>
			<div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: h, padding: '0 2px' }}>
				{data.map((d) => (
					<div key={d.month} style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%' }} title={`${labelOf(d.month)}: ${d.issues} issues, ${d.critHigh} Critical/High`}>
						<div className="small num" style={{ textAlign: 'center' }}>{d.issues || ''}</div>
						<div style={{ height: `${(d.issues / max) * (h - 20)}px`, background: '#4C80FF', borderRadius: '6px 6px 0 0', position: 'relative', minHeight: d.issues ? 3 : 0 }}>
							<div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: `${d.issues ? (d.critHigh / d.issues) * 100 : 0}%`, background: '#F00D69', borderRadius: d.critHigh === d.issues ? '6px 6px 0 0' : 0 }} />
						</div>
					</div>
				))}
			</div>
			<div style={{ display: 'flex', gap: 6, marginTop: 4 }}>{data.map((d) => <div key={d.month} className="small muted" style={{ flex: 1, textAlign: 'center' }}>{labelOf(d.month)}</div>)}</div>
			<div className="legend"><span><i style={{ background: '#4C80FF' }} />All issues</span><span><i style={{ background: '#F00D69' }} />Critical / High</span></div>
		</div>
	);
}

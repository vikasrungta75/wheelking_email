import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, RangeBar, useRange, Loading, ErrorBox, Cat, Tabs, Stat } from '../components/ui';
import { n, d, dt } from '../lib/format';

export default function Issues() {
	const [sp, setSp] = useSearchParams();
	const tab = sp.get('tab') || 'items';
	const set = (k: string, v: string) => { const p = new URLSearchParams(sp); if (v) p.set(k, v); else p.delete(k); setSp(p, { replace: true }); };
	return (
		<div className="page">
			<div className="page-h"><h1><span className="kw">Repeat</span> issues and offenders</h1><RangeBar /></div>
			<p className="muted">The same problem reported day after day, counted once. <b>Persistent issues</b>: each order, truck or T-Check and how long it has stayed in a report. <b>Repeat offenders</b>: the trucks, drivers, customers, teams and dispatchers that turn up across the most reports and days. <b>By report</b>: how sticky each report is.</p>
			<Tabs value={tab} onChange={(k) => { const p = new URLSearchParams(sp); p.set('tab', k); p.delete('entity'); p.delete('value'); setSp(p, { replace: true }); }}
				tabs={[{ key: 'items', label: 'Persistent issues' }, { key: 'offenders', label: 'Repeat offenders' }, { key: 'reports', label: 'By report' }]} />
			{tab === 'items' && <Items sp={sp} set={set} />}
			{tab === 'offenders' && <Offenders sp={sp} set={set} />}
			{tab === 'reports' && <ByReport sp={sp} set={set} />}
		</div>
	);
}

type P = { sp: URLSearchParams; set: (k: string, v: string) => void };

function Timeline({ value, dim, onClose }: { value: string; dim?: string; onClose: () => void }) {
	const { from, to } = useRange();
	const tl = useQuery({ queryKey: ['entity', value, dim, from, to], queryFn: () => api(`/api/entity${qs({ key: value, dim, from, to })}`) });
	return (
		<Card title={<>Everything reported about <b>{value}</b></>} right={<button className="link" onClick={onClose}>Close</button>}>
			{tl.isLoading ? <Loading /> : (
				<>
					<p className="muted">{n(tl.data?.length)} lines in {new Set((tl.data || []).map((x: any) => x.family_name)).size} report(s), on {new Set((tl.data || []).map((x: any) => x.day)).size} day(s){tl.data?.length >= 500 ? ' (latest 500 shown)' : ''}.</p>
					<div className="table-wrap"><table className="tbl small">
						<thead><tr><th>Sent</th><th>Report</th><th>Team / person</th><th>Details</th></tr></thead>
						<tbody>{(tl.data || []).slice(0, 300).map((x: any, i: number) => (
							<tr key={i}><td className="date">{x.message_id ? <Link to={`/messages/${x.message_id}`}>{dt(x.sent_at)}</Link> : dt(x.sent_at)}</td><td><Cat c={x.category} label={x.family_name} /></td><td>{[x.team, x.person].filter(Boolean).join(' · ')}</td>
								<td>{Object.entries(x.cells || {}).slice(0, 8).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td></tr>))}</tbody>
					</table></div>
				</>)}
		</Card>
	);
}

function Items({ sp, set }: P) {
	const { from, to } = useRange();
	const entity = sp.get('entity');
	const [find, setFind] = useState(sp.get('q') || '');
	const params = { from, to, category: sp.get('category'), family: sp.get('family'), minDays: sp.get('minDays') || 3, open: sp.get('open'), q: sp.get('q'), statusLists: sp.get('statusLists') };
	const q = useQuery({ queryKey: ['issues', params], queryFn: () => api(`/api/issues${qs(params)}`) });
	const cats = useQuery({ queryKey: ['catalogue'], queryFn: () => api('/api/catalogue'), staleTime: 300_000 });
	return (
		<>
			<div className="filters">
				<select value={sp.get('category') || ''} onChange={(e) => set('category', e.target.value)}>
					<option value="">All groups</option>{(cats.data?.categories || []).map((c: any) => <option key={c.key} value={c.key}>{c.label}</option>)}
				</select>
				<select value={sp.get('family') || ''} onChange={(e) => set('family', e.target.value)}>
					<option value="">All exception reports</option>{(cats.data?.families || []).filter((f: any) => f.kind === 'exception' && f.entity_column).map((f: any) => <option key={f.key} value={f.key}>{f.name}{f.status_list ? ' (status list)' : ''}</option>)}
				</select>
				<label className="inline">Reported on at least <input type="number" min={1} max={90} value={params.minDays} onChange={(e) => set('minDays', e.target.value)} style={{ width: 60 }} /> days</label>
				<label className="inline"><input type="checkbox" checked={sp.get('open') === '1'} onChange={(e) => set('open', e.target.checked ? '1' : '')} /> still open only</label>
				<label className="inline"><input type="checkbox" checked={sp.get('statusLists') === '1'} onChange={(e) => set('statusLists', e.target.checked ? '1' : '')} /> include status lists</label>
				<form onSubmit={(e) => { e.preventDefault(); set('q', find); }}><input placeholder="Order, truck, customer…" value={find} onChange={(e) => setFind(e.target.value)} /></form>
				<a className="btn" href={`/api/issues.csv${qs(params)}`}>Download CSV</a>
			</div>
			{entity && <Timeline value={entity} onClose={() => set('entity', '')} />}
			<Card>
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
					<>
						<div className="muted small">{n(q.data.issues.length)} items{q.data.issues.length >= 500 ? ' (first 500)' : ''}. <i>Came back</i> = how many separate times it was reported after a gap of a day or more.</div>
						<div className="table-wrap" style={{ maxHeight: 720 }}><table className="tbl">
							<thead><tr><th>Item</th><th>Report</th><th className="num">Days</th><th className="num">Times</th><th className="num">Came back</th><th>First</th><th>Last</th><th>Status</th><th>Team / person</th><th>Latest details</th></tr></thead>
							<tbody>{q.data.issues.map((i: any) => (
								<tr key={`${i.family_key}|${i.entity_key}`} className={`click ${entity === i.entity_key ? 'sel' : ''}`} onClick={() => set('entity', i.entity_key)}>
									<td><b>{i.entity_key}</b></td><td><Cat c={i.category} label={i.family_name} /></td><td className="num">{i.days}</td><td className="num">{i.hits}</td><td className="num">{i.comebacks > 1 ? i.comebacks : ''}</td>
									<td className="date">{d(i.first_day)}</td><td className="date">{d(i.last_day)}</td><td>{i.open ? <span className="rag rag-amber">open</span> : <span className="rag rag-green">cleared</span>}</td>
									<td>{[i.team, i.division, i.person].filter(Boolean).join(' · ') || '—'}</td>
									<td className="small">{Object.entries(i.last_cells || {}).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td>
								</tr>))}</tbody>
						</table></div>
						{!q.data.issues.length && <div className="empty">Nothing matches</div>}
					</>)}
			</Card>
		</>
	);
}

function Offenders({ sp, set }: P) {
	const { from, to } = useRange();
	const [, setSp] = useSearchParams();
	const dim = sp.get('dim') || 'truck';
	const value = sp.get('value');
	const [find, setFind] = useState(sp.get('q') || '');
	const params = { from, to, dim, category: sp.get('category'), minDays: sp.get('minDays') || 2, statusLists: sp.get('statusLists'), q: sp.get('q') };
	const q = useQuery({ queryKey: ['offenders', params], queryFn: () => api(`/api/offenders${qs(params)}`) });
	const cats = useQuery({ queryKey: ['catalogue'], queryFn: () => api('/api/catalogue'), staleTime: 300_000 });
	const rows = q.data?.offenders || [];
	const label = (q.data?.dimensions || []).find((x: any) => x.key === dim)?.label || dim;
	return (
		<>
			<div className="filters">
				<div className="tabs">{(q.data?.dimensions || [{ key: 'truck', label: 'Trucks' }]).map((x: any) => <button key={x.key} className={dim === x.key ? 'on' : ''} onClick={() => { const p = new URLSearchParams(sp); p.delete('value'); p.delete('q'); p.set('dim', x.key); setSp(p, { replace: true }); setFind(''); }}>{x.label}</button>)}</div>
				<select value={sp.get('category') || ''} onChange={(e) => set('category', e.target.value)}>
					<option value="">All groups</option>{(cats.data?.categories || []).map((c: any) => <option key={c.key} value={c.key}>{c.label}</option>)}
				</select>
				<label className="inline">On at least <input type="number" min={1} max={90} value={params.minDays} onChange={(e) => set('minDays', e.target.value)} style={{ width: 60 }} /> days</label>
				<label className="inline"><input type="checkbox" checked={sp.get('statusLists') === '1'} onChange={(e) => set('statusLists', e.target.checked ? '1' : '')} /> include status lists</label>
				<form onSubmit={(e) => { e.preventDefault(); set('q', find); }}><input placeholder="Find" value={find} onChange={(e) => setFind(e.target.value)} /></form>
				<a className="btn" href={`/api/offenders.csv${qs(params)}`}>Download CSV</a>
			</div>
			{q.data && <div className="stats">
				<Stat label={`${label.toLowerCase()} reported on ${params.minDays}+ days`} value={n(rows.length)} sub={rows.length >= 300 ? 'first 300 shown' : undefined} />
				<Stat label="still being reported" value={n(rows.filter((r: any) => r.open).length)} />
				<Stat label="rising (last 7 days vs the 7 before)" value={n(rows.filter((r: any) => r.trend === 'up').length)} tone="warn" />
				<Stat label="in 3 or more reports" value={n(rows.filter((r: any) => r.reports >= 3).length)} />
			</div>}
			{value && <Timeline value={value} dim={dim} onClose={() => set('value', '')} />}
			<Card>
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
					<div className="table-wrap" style={{ maxHeight: 720 }}><table className="tbl">
						<thead><tr><th>{label.replace(/s$/, '').replace(/ and people$/, '')}</th><th className="num">Days</th><th className="num">Reports</th><th className="num">Items</th><th className="num">Lines</th><th>Trend</th><th>Status</th><th>First</th><th>Last</th>{!['team', 'person'].includes(dim) && <th>Team / person</th>}<th>Reports it appears in</th></tr></thead>
						<tbody>{rows.map((o: any) => (
							<tr key={o.value} className={`click ${value === o.value ? 'sel' : ''}`} onClick={() => set('value', o.value)}>
								<td><b>{o.value}</b></td><td className="num">{o.days}</td><td className="num">{o.reports}</td><td className="num">{n(o.items)}</td><td className="num">{n(o.lines)}</td>
								<td>{o.trend === 'up' ? <span className="rag rag-red">rising</span> : o.trend === 'down' ? <span className="rag rag-green">falling</span> : <span className="muted small">steady</span>}<div className="small muted">{o.lines_last7} vs {o.lines_prev7}</div></td>
								<td>{o.open ? <span className="rag rag-amber">open</span> : <span className="rag rag-green">cleared</span>}</td>
								<td className="date">{d(o.first_day)}</td><td className="date">{d(o.last_day)}</td>
								{!['team', 'person'].includes(dim) && <td className="small">{[o.team, o.person].filter(Boolean).join(' · ') || '—'}</td>}
								<td className="small">{o.reports_list.map((r: any) => `${r.name} (${r.lines})`).join(' · ')}</td>
							</tr>))}</tbody>
					</table>{!rows.length && <div className="empty">Nothing matches</div>}</div>)}
			</Card>
		</>
	);
}

function ByReport({ sp, set }: P) {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['stickiness', from, to, sp.get('statusLists')], queryFn: () => api(`/api/stickiness${qs({ from, to, statusLists: sp.get('statusLists') })}`) });
	return (
		<>
			<div className="filters"><label className="inline"><input type="checkbox" checked={sp.get('statusLists') === '1'} onChange={(e) => set('statusLists', e.target.checked ? '1' : '')} /> include status lists</label></div>
			<Card>
				<p className="small muted">For each exception report: how many distinct items it listed, how many were listed on more than one day, how long they stay, and how many are still open. A high repeat share means the report keeps telling people the same thing: either the issue is not being fixed, or the report is really a status list.</p>
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
					<div className="table-wrap" style={{ maxHeight: 760 }}><table className="tbl">
						<thead><tr><th>Report</th><th className="num">Items</th><th className="num">Repeated</th><th className="num">Repeat share</th><th className="num">7+ days</th><th className="num">14+ days</th><th className="num">30+ days</th><th className="num">Average days</th><th className="num">Longest</th><th className="num">Open now</th><th className="num">Open 7+ days</th></tr></thead>
						<tbody>{q.data.reports.map((r: any) => (
							<tr key={r.family_key}>
								<td><Link to={`/issues?tab=items&family=${encodeURIComponent(r.family_key)}&minDays=2`}><Cat c={r.category} label={r.name} /></Link>{r.status_list && <span className="tag">status list</span>}</td>
								<td className="num">{n(r.items)}</td><td className="num">{n(r.repeated)}</td>
								<td className="num"><span className="pct-bar"><i style={{ width: `${r.repeat_pct}%` }} /></span>{r.repeat_pct}%</td>
								<td className="num">{n(r.over7)}</td><td className="num">{n(r.over14)}</td><td className="num">{n(r.over30)}</td><td className="num">{r.avg_days}</td><td className="num">{r.max_days}</td>
								<td className="num">{n(r.open)}</td><td className="num"><b>{n(r.open_over7)}</b></td>
							</tr>))}</tbody>
					</table></div>)}
			</Card>
		</>
	);
}

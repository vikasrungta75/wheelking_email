import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, RangeBar, useRange, Loading, ErrorBox, Cat } from '../components/ui';
import { n, d, dt } from '../lib/format';

export default function Issues() {
	const { from, to } = useRange();
	const [sp, setSp] = useSearchParams();
	const entity = sp.get('entity');
	const set = (k: string, v: string) => { const p = new URLSearchParams(sp); if (v) p.set(k, v); else p.delete(k); setSp(p, { replace: true }); };
	const [find, setFind] = useState(sp.get('q') || '');
	const params = { from, to, category: sp.get('category'), family: sp.get('family'), minDays: sp.get('minDays') || 3, open: sp.get('open'), q: sp.get('q') };
	const q = useQuery({ queryKey: ['issues', params], queryFn: () => api(`/api/issues${qs(params)}`) });
	const cats = useQuery({ queryKey: ['catalogue'], queryFn: () => api('/api/catalogue'), staleTime: 300_000 });
	const tl = useQuery({ queryKey: ['entity', entity, from, to], queryFn: () => api(`/api/entity${qs({ key: entity, from, to })}`), enabled: !!entity });
	return (
		<div className="page">
			<div className="page-h"><h1>Persistent issues</h1><RangeBar /></div>
			<p className="muted">The same order, probill, truck, trailer, contract or T-Check reported by an exception report on several days. Each is counted once, however many alert emails mentioned it.</p>
			<div className="filters">
				<select value={sp.get('category') || ''} onChange={(e) => set('category', e.target.value)}>
					<option value="">All groups</option>{(cats.data?.categories || []).map((c: any) => <option key={c.key} value={c.key}>{c.label}</option>)}
				</select>
				<select value={sp.get('family') || ''} onChange={(e) => set('family', e.target.value)}>
					<option value="">All exception reports</option>{(cats.data?.families || []).filter((f: any) => f.kind === 'exception' && f.entity_column).map((f: any) => <option key={f.key} value={f.key}>{f.name}</option>)}
				</select>
				<label className="inline">Reported on at least <input type="number" min={1} max={90} value={params.minDays} onChange={(e) => set('minDays', e.target.value)} style={{ width: 60 }} /> days</label>
				<label className="inline"><input type="checkbox" checked={sp.get('open') === '1'} onChange={(e) => set('open', e.target.checked ? '1' : '')} /> still open only</label>
				<form onSubmit={(e) => { e.preventDefault(); set('q', find); }}><input placeholder="Order, truck, customer…" value={find} onChange={(e) => setFind(e.target.value)} /></form>
				<a className="btn" href={`/api/issues.csv${qs(params)}`}>Download CSV</a>
			</div>
			{entity && (
				<Card title={<>Everything reported about <b>{entity}</b></>} right={<button className="link" onClick={() => set('entity', '')}>Close</button>}>
					{tl.isLoading ? <Loading /> : (
						<>
							<p className="muted">{n(tl.data?.length)} lines in {new Set((tl.data || []).map((x: any) => x.family_name)).size} report(s), on {new Set((tl.data || []).map((x: any) => x.day)).size} day(s).</p>
							<table className="tbl small">
								<thead><tr><th>Sent</th><th>Report</th><th>Team</th><th>Details</th></tr></thead>
								<tbody>{(tl.data || []).slice(0, 200).map((x: any, i: number) => (
									<tr key={i}><td><Link to={`/messages/${x.message_id}`}>{dt(x.sent_at)}</Link></td><td><Cat c={x.category} label={x.family_name} /></td><td>{x.team || ''}</td>
										<td>{Object.entries(x.cells || {}).slice(0, 8).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td></tr>))}</tbody>
							</table>
						</>)}
				</Card>)}
			<Card>
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
					<>
						<div className="muted small">{n(q.data.issues.length)} items{q.data.issues.length >= 500 ? ' (first 500)' : ''}</div>
						<div className="table-wrap" style={{ maxHeight: 720 }}><table className="tbl">
							<thead><tr><th>Item</th><th>Report</th><th className="num">Days</th><th className="num">Times</th><th>First</th><th>Last</th><th>Status</th><th>Team / person</th><th>Latest details</th></tr></thead>
							<tbody>{q.data.issues.map((i: any) => (
								<tr key={`${i.family_key}|${i.entity_key}`} className={`click ${entity === i.entity_key ? 'sel' : ''}`} onClick={() => set('entity', i.entity_key)}>
									<td><b>{i.entity_key}</b></td><td><Cat c={i.category} label={i.family_name} /></td><td className="num">{i.days}</td><td className="num">{i.hits}</td>
									<td className="date">{d(i.first_day)}</td><td className="date">{d(i.last_day)}</td><td>{i.open ? <span className="rag rag-amber">open</span> : <span className="rag rag-green">cleared</span>}</td>
									<td>{[i.team, i.division, i.person].filter(Boolean).join(' · ') || '—'}</td>
									<td className="small">{Object.entries(i.last_cells || {}).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td>
								</tr>))}</tbody>
						</table></div>
						{!q.data.issues.length && <div className="empty">Nothing matches</div>}
					</>)}
			</Card>
		</div>
	);
}

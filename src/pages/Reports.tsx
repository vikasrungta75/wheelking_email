import React, { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, RangeBar, useRange, Loading, ErrorBox, Cat } from '../components/ui';
import { Sparkline } from '../components/Charts';
import { n, dt, addDays, CAT_COLORS } from '../lib/format';

export default function Reports() {
	const { from, to } = useRange();
	const [sp, setSp] = useSearchParams();
	const category = sp.get('category') || '';
	const [find, setFind] = useState('');
	const [kind, setKind] = useState('');
	const nav = useNavigate();
	const q = useQuery({ queryKey: ['reports', from, to], queryFn: () => api(`/api/reports${qs({ from, to })}`) });
	const days = useMemo(() => { const out: string[] = []; for (let x = from; x <= to; x = addDays(x, 1)) out.push(x); return out; }, [from, to]);
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const cats = q.data.categories;
	const list = q.data.families.filter((f: any) => (!category || f.category === category) && (!kind || f.kind === kind) && (!find || f.name.toLowerCase().includes(find.toLowerCase())));
	const nDays = days.length;
	return (
		<div className="page">
			<div className="page-h"><h1>Reports</h1><RangeBar /></div>
			<p className="muted">Every kind of system-generated report email, recognised from its subject. Exceptions need someone to act on each line; KPI reports are figures to read.</p>
			<div className="filters">
				<button className={`chip ${!category ? 'on' : ''}`} onClick={() => setSp({})}>All groups</button>
				{cats.filter((c: any) => q.data.families.some((f: any) => f.category === c.key)).map((c: any) => (
					<button key={c.key} className={`chip ${category === c.key ? 'on' : ''}`} style={{ borderColor: CAT_COLORS[c.key] }} onClick={() => { const p = new URLSearchParams(sp); p.set('category', c.key); setSp(p); }}>{c.label}</button>
				))}
				<select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option><option value="exception">Exceptions</option><option value="kpi">KPI reports</option><option value="notice">Notices</option></select>
				<input placeholder="Find a report" value={find} onChange={(e) => setFind(e.target.value)} />
			</div>
			<Card>
				<table className="tbl">
					<thead><tr><th>Report</th><th>Group</th><th>Kind</th><th className="num">Emails</th><th className="num">A day</th><th className="num">Lines</th><th>Lines a day</th><th>Teams</th><th>Last</th></tr></thead>
					<tbody>{list.map((f: any) => (
						<tr key={f.key} className="click" onClick={() => nav(`/reports/${encodeURIComponent(f.key)}${qs({ from, to })}`)}>
							<td><b>{f.name}</b>{f.action_required ? <span className="tag">response required</span> : null}</td>
							<td><Cat c={f.category} label={cats.find((c: any) => c.key === f.category)?.label} /></td>
							<td>{f.kind}</td>
							<td className="num">{n(f.emails)}</td><td className="num">{(f.emails / nDays).toFixed(f.emails / nDays < 10 ? 1 : 0)}</td><td className="num">{n(f.lines)}</td>
							<td><Sparkline values={days.map((x) => f.spark[x] || 0)} color={CAT_COLORS[f.category]} /></td>
							<td className="small">{(f.teams || []).slice(0, 4).join(', ')}{(f.teams || []).length > 4 ? '…' : ''}</td>
							<td className="small">{dt(f.last_at)}</td>
						</tr>))}</tbody>
				</table>
				{!list.length && <div className="empty">No report emails in this period</div>}
			</Card>
		</div>
	);
}

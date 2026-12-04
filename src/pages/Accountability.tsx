import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Stat, RangeBar, useRange, Loading, ErrorBox, Tabs, Cat } from '../components/ui';
import { n, d, dt } from '../lib/format';

const Trend = ({ t }: { t: string }) => (t === 'up' ? <span className="rag rag-red">rising</span> : t === 'down' ? <span className="rag rag-green">falling</span> : <span className="muted small">flat</span>);

/** Accountability: who has not done what they should, and whether alerts get a response (skills S06, S07, S18). */
export default function Accountability() {
	const [sp, setSp] = useSearchParams();
	const tab = sp.get('tab') || 'scorecard';
	const setTab = (t: string) => { const p = new URLSearchParams(sp); p.set('tab', t); setSp(p, { replace: true }); };
	return (
		<div className="page">
			<div className="page-h"><h1><span className="kw">Accountability</span> by person</h1><RangeBar /></div>
			<p className="muted">People named in the reports (dispatchers, planners, carrier coordinators) and what is still open against their name: PODs not uploaded, inspections not completed, contracts not closed, ETAs not updated and more. Counts, not rates, until workload per person is available. For coaching; names come from the reports and the <Link to="/people">People</Link> directory.</p>
			<Tabs value={tab} onChange={setTab} tabs={[{ key: 'scorecard', label: 'Scorecard' }, { key: 'reports', label: 'By report' }, { key: 'responses', label: 'Responses to alerts' }]} />
			{tab === 'scorecard' && <Scorecard person={sp.get('person') || ''} />}
			{tab === 'reports' && <ByReport />}
			{tab === 'responses' && <Responses />}
		</div>
	);
}

function Scorecard({ person }: { person: string }) {
	const { from, to } = useRange();
	const [team, setTeam] = useState('');
	const [open, setOpen] = useState<string | null>(person ? person.toLowerCase() : null);
	const q = useQuery({ queryKey: ['scorecard', from, to, team], queryFn: () => api(`/api/accountability/scorecard${qs({ from, to, team })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const s = q.data;
	const teams = [...new Set(s.people.map((p: any) => p.team).filter(Boolean))] as string[];
	return (
		<>
			<div className="stats">
				<Stat label="people named in reports" value={n(s.people.filter((p: any) => !p.shared).length)} sub={`${n(s.not_in_directory)} not yet in People`} />
				<Stat label="open items against a name" value={n(s.people.reduce((t: number, p: any) => t + p.open_items, 0))} />
				<Stat label="top 3 two weeks running" value={n(s.top_repeat.length)} tone={s.top_repeat.length ? 'warn' : ''} />
				<Stat label="improved sharply this week" value={n(s.improved.length)} sub={s.improved.slice(0, 3).map((p: any) => p.name).join(', ')} />
			</div>
			<div className="filters">
				{teams.length ? <select value={team} onChange={(e) => setTeam(e.target.value)}><option value="">All teams</option>{teams.map((t) => <option key={t}>{t}</option>)}</select> : <span className="small muted">Add teams in People to filter by team.</span>}
				<a className="btn small" href={`/api/accountability/scorecard.csv${qs({ from, to })}`}>Download CSV</a>
			</div>
			<Card>
				<table className="tbl">
					<thead><tr><th>Person</th><th>Team</th><th className="num">Open items</th><th className="num">Oldest open (days)</th><th className="num">Lines</th><th className="num">Last 7 days</th><th className="num">7 before</th><th>Trend</th><th>Most open in</th><th>Flags</th></tr></thead>
					<tbody>{s.people.map((p: any) => (
						<React.Fragment key={p.pkey}>
							<tr className="click" onClick={() => setOpen(open === p.pkey ? null : p.pkey)}>
								<td><b>{p.name}</b>{p.shared ? <small className="muted"> shared login</small> : null}{p.active === false ? <small className="muted"> left</small> : null}</td>
								<td className="small">{p.team || '—'}</td><td className="num">{n(p.open_items)}</td><td className="num">{p.oldest_open_days || '—'}</td><td className="num">{n(p.lines)}</td>
								<td className="num">{n(p.lines_last7)}</td><td className="num">{n(p.lines_prev7)}</td><td><Trend t={p.trend} /></td><td className="small">{p.worst}</td>
								<td className="small">{p.top_repeat.length ? <span className="rag rag-red">top 3 two weeks</span> : null}{p.new_to.length ? <span className="rag rag-amber">new to {p.new_to.length} report(s)</span> : null}</td>
							</tr>
							{open === p.pkey && <tr><td colSpan={10}><PersonDetail name={p.name} lines={s.lines.filter((l: any) => l.pkey === p.pkey)} /></td></tr>}
						</React.Fragment>))}</tbody>
				</table>
			</Card>
		</>
	);
}

function PersonDetail({ name, lines }: { name: string; lines: any[] }) {
	return (
		<table className="tbl small">
			<thead><tr><th>Report</th><th className="num">Lines</th><th className="num">Days on report</th><th className="num">Items</th><th className="num">Open</th><th className="num">Oldest open</th><th className="num">Last 7</th><th className="num">7 before</th><th>First seen</th><th></th></tr></thead>
			<tbody>{lines.map((l) => (
				<tr key={l.family_key}><td><Cat c={l.category} label={l.family_name} />{l.top_repeat ? <span className="rag rag-red">top 3</span> : null}{l.new_to_report ? <span className="rag rag-amber">new</span> : null}</td>
					<td className="num">{n(l.lines)}</td><td className="num">{n(l.days)}</td><td className="num">{n(l.items)}</td><td className="num">{n(l.open_items)}</td><td className="num">{l.oldest_open_days ?? '—'}</td>
					<td className="num">{n(l.lines_last7)}</td><td className="num">{n(l.lines_prev7)}</td><td>{d(l.first_ever)}</td>
					<td><Link to={`/issues?family=${encodeURIComponent(l.family_key)}&q=&open=1`}>open items →</Link></td></tr>))}</tbody>
			<caption className="small muted" style={{ captionSide: 'bottom', textAlign: 'left' }}>{name}: one line per report that names them. "New" means first named in this report in the last 14 days.</caption>
		</table>
	);
}

function ByReport() {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['scorecard', from, to, ''], queryFn: () => api(`/api/accountability/scorecard${qs({ from, to })}`) });
	const [fam, setFam] = useState('');
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const fams = new Map<string, string>();
	q.data.lines.forEach((l: any) => fams.set(l.family_key, l.family_name));
	const key = fam || [...fams.keys()][0];
	const list = q.data.lines.filter((l: any) => l.family_key === key).sort((a: any, b: any) => b.open_items - a.open_items || b.lines - a.lines);
	return (
		<>
			<div className="filters"><select value={key} onChange={(e) => setFam(e.target.value)}>{[...fams.entries()].map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
			<Card>
				<table className="tbl"><thead><tr><th>Person</th><th>Team</th><th className="num">Open</th><th className="num">Oldest open</th><th className="num">Avg days per item</th><th className="num">Lines</th><th className="num">Last 7</th><th className="num">7 before</th><th>Trend</th></tr></thead>
					<tbody>{list.map((l: any) => <tr key={l.pkey}><td><b>{l.name}</b>{l.top_repeat ? <span className="rag rag-red">top 3</span> : null}{l.new_to_report ? <span className="rag rag-amber">new</span> : null}</td><td className="small">{l.team || '—'}</td>
						<td className="num">{n(l.open_items)}</td><td className="num">{l.oldest_open_days ?? '—'}</td><td className="num">{l.avg_days ?? '—'}</td><td className="num">{n(l.lines)}</td><td className="num">{n(l.lines_last7)}</td><td className="num">{n(l.lines_prev7)}</td><td><Trend t={l.trend} /></td></tr>)}</tbody></table>
			</Card>
		</>
	);
}

function Responses() {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['responses', from, to], queryFn: () => api(`/api/accountability/responses${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const r = q.data;
	return (
		<>
			<div className="stats">
				<Stat label="emails asking for a response" value={n(r.asked)} />
				<Stat label="replies seen" value={n(r.replies)} sub={r.rate_pct != null ? `${r.rate_pct}% of those asked` : ''} tone="warn" />
				<Stat label="people who replied" value={n(r.repliers.length)} />
			</div>
			<p className="muted">Only replies in the mailboxes read are visible. Replies sent to team mailboxes, or action taken in the TMS without a reply, do not show here: the "drops off the report" columns show whether items were fixed anyway.</p>
			<div className="grid2">
				<Card title="By report">
					<table className="tbl small"><thead><tr><th>Report</th><th className="num">Asked</th><th className="num">Replies</th><th className="num">Items fixed</th><th className="num">Still open</th><th className="num">Median days to fix</th></tr></thead>
						<tbody>{r.reports.slice(0, 40).map((x: any) => <tr key={x.family_key}><td>{x.name}</td><td className="num">{n(x.asked)}</td><td className="num">{n(x.replies)}</td><td className="num">{n(x.resolved)}</td><td className="num">{n(x.still_open)}</td><td className="num">{x.median_days_to_resolve ?? '—'}</td></tr>)}</tbody></table>
				</Card>
				<Card title="Who replies">
					<table className="tbl small"><tbody>{r.repliers.map((x: any) => <tr key={x.address}><td>{x.name || x.address}</td><td className="num">{n(x.replies)} replies</td><td className="num">{n(x.reports)} reports</td><td>{d(x.last_at)}</td></tr>)}</tbody></table>
					<h4>Latest replies</h4>
					<table className="tbl small"><tbody>{r.recent.slice(0, 15).map((x: any, i: number) => <tr key={i}><td className="nowrap">{dt(x.at)}</td><td>{x.name || x.address}</td><td>{x.subject}</td></tr>)}</tbody></table>
				</Card>
			</div>
		</>
	);
}

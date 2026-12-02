import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, RangeBar, useRange, Loading, ErrorBox, Cat, Stat, CellsTable, Tabs, Rag } from '../components/ui';
import { DayBars, HBars } from '../components/Charts';
import { n, d, dt } from '../lib/format';

export default function ReportDetail() {
	const { key = '' } = useParams();
	const { from, to } = useRange();
	const nav = useNavigate();
	const [tab, setTab] = useState('issues');
	const q = useQuery({ queryKey: ['report', key, from, to], queryFn: () => api(`/api/reports/${encodeURIComponent(key)}${qs({ from, to })}`) });
	const msgs = useQuery({ queryKey: ['report-msgs', key, from, to], queryFn: () => api(`/api/reports/${encodeURIComponent(key)}/messages${qs({ from, to })}`), enabled: tab === 'emails' });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const r = q.data;
	const f = r.family;
	const emails = r.daily.reduce((s: number, x: any) => s + x.emails, 0);
	const lines = r.daily.reduce((s: number, x: any) => s + x.lines, 0);
	const open = r.issues.filter((i: any) => i.open).length;
	return (
		<div className="page">
			<div className="page-h"><div><Link to={`/reports${qs({ from, to })}`} className="muted">← Reports</Link><h1>{f.name}</h1></div><RangeBar /></div>
			<p><Cat c={f.category} /> <span className="tag">{f.kind}</span>{f.action_required ? <span className="tag">response required</span> : null}{f.status_list ? <span className="tag">status list</span> : null} {f.description} <Link className="small" to="/rules">Rules for this report</Link></p>
			<div className="stats">
				<Stat label="emails" value={n(emails)} sub={`${(emails / Math.max(1, r.daily.length)).toFixed(1)} a day`} />
				<Stat label="table lines" value={n(lines)} />
				<Stat label={`distinct ${f.entity_column || 'items'}`} value={f.entity_column ? n(r.issues.length) : '—'} sub={f.entity_column ? `${n(open)} still being reported` : 'no identifying column set'} />
				<Stat label="lines per distinct item" value={f.entity_column && r.issues.length ? (lines / r.issues.length).toFixed(1) : '—'} sub="how often the same item repeats" />
			</div>
			<div className="grid2">
				<Card title="Per day"><DayBars data={r.daily} series={[{ key: 'lines', label: 'lines', color: '#1971c2' }]} /></Card>
				<Card title={r.byPerson.length ? 'By person' : 'By team'}>
					<HBars rows={(r.byPerson.length ? r.byPerson.map((p: any) => ({ label: p.person, value: p.lines, sub: `${p.emails} emails` })) : r.byTeam.map((t: any) => ({ label: `${t.team}${t.division !== '—' ? ` · ${t.division}` : ''}`, value: t.lines, sub: `${t.emails} emails` }))).slice(0, 15)} />
				</Card>
			</div>
			<Card title="What the AI read" right={<span className="small muted">{n(r.ai.read)} of {n(emails)} emails read{r.ai.pending ? `, ${n(r.ai.pending)} waiting` : ''} · <span className="dot red" />{n(r.ai.red)} <span className="dot amber" />{n(r.ai.amber)} <span className="dot green" />{n(r.ai.green)}</span>}>
				{r.readings.length ? <table className="tbl small"><tbody>{r.readings.map((x: any) => (
					<tr key={x.id} className="click" onClick={() => nav(`/messages/${x.id}`)}><td className="date">{dt(x.sent_at)}</td><td><Rag v={x.severity} /></td><td>{x.summary}{x.notable?.length ? <div className="muted">{x.notable.slice(0, 2).map((y: any) => `${y.item}: ${y.why}`).join(' · ')}</div> : null}</td><td>{x.team || x.person || ''}</td></tr>))}</tbody></table>
					: <div className="empty small">Not read by the AI yet (Settings → AI).</div>}
				{r.checks.length > 0 && <div className="warn-box" style={{ marginTop: 10 }}>The AI disagrees with the rules for this report: {r.checks.map((c: any) => c.detail).join(' · ')} <Link to="/rules">Review in Rules → AI checks</Link></div>}
			</Card>
			<Tabs value={tab} onChange={setTab} tabs={[{ key: 'issues', label: `Items (${r.issues.length})` }, { key: 'latest', label: 'Latest email' }, { key: 'emails', label: 'Emails' }, { key: 'who', label: 'Recipients and timing' }]} />
			{tab === 'issues' && (
				<Card right={<a className="btn" href={`/api/reports/${encodeURIComponent(key)}/rows.csv${qs({ from, to })}`}>Download all lines (CSV)</a>}>
					{f.entity_column ? (
						<div className="table-wrap"><table className="tbl">
							<thead><tr><th>{f.entity_column}</th><th className="num">Days reported</th><th className="num">Times</th><th>First</th><th>Last</th><th>Open</th><th>Team / person</th><th>Latest details</th></tr></thead>
							<tbody>{r.issues.slice(0, 300).map((i: any) => (
								<tr key={i.entity_key} className="click" onClick={() => nav(`/issues?tab=items&statusLists=1&entity=${encodeURIComponent(i.entity_key)}`)}>
									<td><b>{i.entity_key}</b></td><td className="num">{i.days}</td><td className="num">{i.hits}</td><td className="date">{d(i.first_day)}</td><td className="date">{d(i.last_day)}</td>
									<td>{i.open ? <span className="rag rag-amber">open</span> : <span className="rag rag-green">cleared</span>}</td><td>{i.team || i.person || '—'}</td>
									<td className="small">{Object.entries(i.last_cells || {}).filter(([k]) => k !== f.entity_column).slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(' · ')}</td>
								</tr>))}</tbody>
						</table></div>) : <div className="empty">This report has no identifying column, so repeats cannot be counted. An administrator can set one in Rules → Report rules.</div>}
				</Card>)}
			{tab === 'latest' && r.latest && <Card title={<Link to={`/messages/${r.latest.id}`}>{r.latest.subject}</Link>} right={dt(r.latest.sent_at)}><CellsTable rows={r.latestRows} /></Card>}
			{tab === 'emails' && <Card>{msgs.isLoading ? <Loading /> : (
				<table className="tbl"><thead><tr><th>Sent</th><th>Subject</th><th>Team</th><th>Person</th><th className="num">Lines</th></tr></thead>
					<tbody>{(msgs.data || []).map((m: any) => <tr key={m.id} className="click" onClick={() => nav(`/messages/${m.id}`)}><td className="small">{dt(m.sent_at)}</td><td>{m.subject}{m.ai_severity && <> <Rag v={m.ai_severity} /></>}</td><td>{m.team || ''}</td><td>{m.person || ''}</td><td className="num">{m.row_count}</td></tr>)}</tbody></table>)}</Card>}
			{tab === 'who' && (
				<div className="grid2">
					<Card title="Sent to"><HBars rows={r.recipients.map((x: any) => ({ label: x.addr, value: x.n }))} /></Card>
					<Card title="Hour of the day (Wheel King time)"><HBars rows={Array.from({ length: 24 }, (_, h) => ({ label: `${String(h).padStart(2, '0')}:00`, value: r.hours.find((x: any) => x.h === h)?.n || 0 }))} /></Card>
				</div>)}
		</div>
	);
}

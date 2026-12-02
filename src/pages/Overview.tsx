import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Stat, RangeBar, useRange, Loading, ErrorBox, Cat, Rag } from '../components/ui';
import { DayBars, HBars } from '../components/Charts';
import { Markdown } from '../lib/md';
import { n, d, CAT_COLORS } from '../lib/format';

export default function Overview() {
	const { from, to } = useRange();
	const nav = useNavigate();
	const q = useQuery({ queryKey: ['overview', from, to], queryFn: () => api(`/api/overview${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const o = q.data;
	const days = Math.max(1, o.daily.length);
	const catLabel = (k: string) => o.categories.find((c: any) => c.key === k)?.label || k;
	const rag = Object.fromEntries(o.rag.map((r: any) => [r.rag, r.n]));
	return (
		<div className="page">
			<div className="page-h"><h1>Overview</h1><RangeBar /></div>
			<div className="stats">
				<Stat label="emails read" value={n(o.totals.emails)} sub={`${n(Math.round(o.totals.emails / days))} a day`} />
				<Stat label="system report emails" value={n(o.totals.reports)} sub={`${n(o.recipients.deliveries)} deliveries to inboxes`} />
				<Stat label="exception lines in those reports" value={n(o.lines.exception_lines)} sub={`${n(o.lines.lines)} table lines in all`} />
				<Stat label="conversations (people's email)" value={n(o.totals.conversations)} sub={<><span className="dot red" />{n(rag.red || 0)} red · <span className="dot amber" />{n(rag.amber || 0)} amber</>} />
				<Stat label="open alerts" value={<Link to="/alerts">{n(o.alerts.open)}</Link>} sub={`${n(o.alerts.total)} in 30 days`} tone={o.alerts.open ? 'warn' : ''} />
			</div>
			<div className="grid2">
				<Card title="Exception lines a day" right={<small className="muted">from system reports</small>}>
					<DayBars data={o.daily.map((r: any) => ({ ...r, other: r.lines - r.exceptions }))} series={[{ key: 'exceptions', label: 'exceptions', color: '#d9480f' }, { key: 'other', label: 'KPI and notices', color: '#ced4da' }]} />
				</Card>
				<Card title="By group" right={<small className="muted">table lines</small>}>
					<HBars rows={o.byCategory.map((c: any) => ({ label: catLabel(c.category), value: c.lines, color: CAT_COLORS[c.category], sub: `${n(c.emails)} emails` }))} onClick={(label) => nav(`/reports?category=${o.categories.find((c: any) => c.label === label)?.key || ''}`)} />
				</Card>
			</div>
			<div className="grid2">
				<Card title="Still open: reported day after day" right={<Link to="/issues?open=1">All persistent issues →</Link>}>
					{o.issues.length ? (
						<table className="tbl">
							<thead><tr><th>Item</th><th>Report</th><th className="num">Days</th><th>Team / person</th></tr></thead>
							<tbody>{o.issues.map((i: any) => (
								<tr key={`${i.family_key}|${i.entity_key}`} className="click" onClick={() => nav(`/issues?entity=${encodeURIComponent(i.entity_key)}&family=${encodeURIComponent(i.family_key)}`)}>
									<td><b>{i.entity_key}</b>{i.last_cells?.Customer ? <small className="muted"> {i.last_cells.Customer}</small> : null}</td>
									<td><Cat c={i.category} label={i.family_name} /></td><td className="num">{i.days}</td><td>{i.team || i.person || '—'}</td>
								</tr>))}</tbody>
						</table>) : <div className="empty">Nothing reported on 3 or more days</div>}
				</Card>
				<Card title="Latest daily briefing" right={<Link to="/briefing">All briefings →</Link>}>
					{o.digest ? <><div className="muted small">{d(o.digest.day)} · {o.digest.model}</div><div className="scroll-300"><Markdown text={o.digest.narrative} /></div></> : <div className="empty">No briefing yet. It is written each morning; you can also create one under Daily briefing.</div>}
				</Card>
			</div>
			<Card title="Most frequent report emails">
				<table className="tbl">
					<thead><tr><th>Report</th><th>Group</th><th className="num">Emails</th><th className="num">A day</th><th className="num">Lines</th></tr></thead>
					<tbody>{o.topFamilies.map((f: any) => (
						<tr key={f.key} className="click" onClick={() => nav(`/reports/${encodeURIComponent(f.key)}`)}>
							<td>{f.name}</td><td><Cat c={f.category} label={catLabel(f.category)} /></td><td className="num">{n(f.emails)}</td><td className="num">{n(Math.round(f.emails / days))}</td><td className="num">{n(f.lines)}</td>
						</tr>))}</tbody>
				</table>
			</Card>
			{(rag.red || rag.amber) ? <p className="muted">Conversations rated <Rag v="red" /> or <Rag v="amber" /> are under <Link to="/conversations">Conversations</Link>.</p> : null}
		</div>
	);
}

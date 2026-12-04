import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Stat, RangeBar, useRange, Loading, ErrorBox, Tabs, Cat } from '../components/ui';
import { DayBars, HBars } from '../components/Charts';
import { n, d, dt } from '../lib/format';
import { useMe } from '../App';

const STATUS: Record<string, { label: string; cls: string }> = {
	on_time: { label: 'on time', cls: 'green' }, late: { label: 'late', cls: 'amber' }, missing: { label: 'missing', cls: 'red' },
	quiet: { label: 'quiet (nothing to report)', cls: 'pending' }, gap: { label: 'long gap', cls: 'amber' }, not_due: { label: 'not due', cls: 'pending' },
};
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** System health: report heartbeat, report robots and errors, mail delivery, data quality (skills S02 to S05, S19). */
export default function Health() {
	const [sp, setSp] = useSearchParams();
	const tab = sp.get('tab') || 'summary';
	const setTab = (t: string) => { const p = new URLSearchParams(sp); p.set('tab', t); setSp(p, { replace: true }); };
	return (
		<div className="page">
			<div className="page-h"><h1><span className="kw">System</span> health</h1><RangeBar /></div>
			<p className="muted">Is the report engine working, are the reports arriving, are they reaching the right people, and can the data be trusted? Skills S02 to S05 and S19 in Knowledge &amp; Skills.</p>
			<Tabs value={tab} onChange={setTab} tabs={[{ key: 'summary', label: 'Summary' }, { key: 'heartbeat', label: 'Report heartbeat' }, { key: 'robots', label: 'Robots and errors' }, { key: 'mail', label: 'Mail delivery' }, { key: 'quality', label: 'Data quality' }]} />
			{tab === 'summary' && <Summary go={setTab} />}
			{tab === 'heartbeat' && <Heartbeat />}
			{tab === 'robots' && <Robots />}
			{tab === 'mail' && <Mail />}
			{tab === 'quality' && <Quality />}
		</div>
	);
}

function Summary({ go }: { go: (t: string) => void }) {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['health-summary', from, to], queryFn: () => api(`/api/health/summary${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const s = q.data;
	return (
		<>
			<div className="stats">
				<Stat label="report runs missing" value={<a className="link" onClick={() => go('heartbeat')}>{n(s.heartbeat.missing)}</a>} sub={`of ${n(s.heartbeat.due)} due · ${n(s.heartbeat.late)} late · ${n(s.heartbeat.gaps)} long gaps`} tone={s.heartbeat.missing ? 'warn' : ''} />
				<Stat label="days with a batch failure" value={n(s.heartbeat.batch_days.length)} sub={s.heartbeat.batch_days.slice(-3).map((x: string) => d(x)).join(', ') || 'none'} tone={s.heartbeat.batch_days.length ? 'warn' : ''} />
				<Stat label="robot stops" value={<a className="link" onClick={() => go('robots')}>{n(s.robots.robot_stops)}</a>} sub={`on ${n(s.robots.robot_days)} days`} tone={s.robots.robot_stops ? 'warn' : ''} />
				<Stat label="report error emails" value={n(s.robots.errors)} sub={`on ${n(s.robots.error_days)} days`} />
				<Stat label="bounced addresses" value={<a className="link" onClick={() => go('mail')}>{n(s.mail.bounced)}</a>} sub={`${n(s.mail.away)} away · ${n(s.mail.overloaded)} overloaded`} tone={s.mail.bounced ? 'warn' : ''} />
				<Stat label="data quality score" value={<a className="link" onClick={() => go('quality')}>{s.quality.score}%</a>} sub={`${n(s.quality.problem_lines)} lines with problems`} />
			</div>
			<p className="muted">The daily briefing and the department health reports use these figures. Alerts for missing reports, batch failures, robot stops, repeated errors, bounced addresses and data quality drops are under <Link to="/alerts">Alerts</Link>.</p>
		</>
	);
}

function Heartbeat() {
	const { from, to } = useRange();
	const isAdmin = useMe().user.role === 'admin';
	const qc = useQueryClient();
	const [day, setDay] = useState('');
	const [edit, setEdit] = useState<any>(null);
	const q = useQuery({ queryKey: ['heartbeat', from, to, day], queryFn: () => api(`/api/health/heartbeat${qs({ from, to, day: day || to })}`) });
	const learn = useMutation({ mutationFn: () => api('/api/health/learn', { body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ['heartbeat'] }) });
	const save = useMutation({ mutationFn: (v: { key: string; patch: any }) => api(`/api/catalogue/${encodeURIComponent(v.key)}`, { method: 'PATCH', body: v.patch }), onSuccess: () => { setEdit(null); qc.invalidateQueries({ queryKey: ['heartbeat'] }); } });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const h = q.data;
	const shown = day || to;
	const problems = h.rows.filter((r: any) => ['missing', 'late', 'gap'].includes(r.status));
	return (
		<>
			<Card title="Report runs a day" right={<small className="muted">click a bar day below to see it</small>}>
				<DayBars data={h.perDay.map((x: any) => ({ day: x.day, missing: x.missing, late: x.late, gaps: x.gaps }))} series={[{ key: 'missing', label: 'missing', color: '#e03131' }, { key: 'late', label: 'late', color: '#f08c00' }, { key: 'gaps', label: 'long gaps', color: '#4C80FF' }]} height={140} />
				<div className="filters">
					<span className="small muted">Day:</span>
					<input type="date" value={shown} min={from} max={to} onChange={(e) => setDay(e.target.value)} />
					{h.perDay.filter((x: any) => x.batch_failure).length ? <span className="small">Batch failures: {h.perDay.filter((x: any) => x.batch_failure).map((x: any) => <a key={x.day} className="link" onClick={() => setDay(x.day)}> {d(x.day)} ({x.missing_reports.length})</a>)}</span> : null}
					{isAdmin && <button className="btn small" onClick={() => learn.mutate()} disabled={learn.isPending}>{learn.isPending ? 'Learning…' : 'Re-learn schedules'}</button>}
				</div>
			</Card>
			<Card title={`On ${d(shown)}: ${problems.length} report${problems.length === 1 ? '' : 's'} missing, late or with a long gap`}>
				{problems.length ? (
					<table className="tbl">
						<thead><tr><th>Report</th><th>Status</th><th>Usual time</th><th>First arrived</th><th className="num">Emails</th><th>Owner</th></tr></thead>
						<tbody>{problems.map((r: any) => (
							<tr key={r.family_key}><td><Link to={`/reports/${encodeURIComponent(r.family_key)}`}>{r.name}</Link></td>
								<td><span className={`rag rag-${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>{r.late_minutes ? <small> {r.late_minutes} min</small> : null}{r.max_gap_hours ? <small> {r.max_gap_hours} h gap</small> : null}</td>
								<td>{r.cadence} {r.expected}</td><td>{r.first_at ? dt(r.first_at) : '—'}</td><td className="num">{n(r.emails)}</td><td>{r.owner || <span className="muted">not set</span>}</td></tr>))}</tbody>
					</table>) : <div className="empty">Every scheduled report arrived on time</div>}
			</Card>
			<Card title="Scheduled reports" right={<small className="muted">learned from the last 8 weeks; owner, schedule and service level can be set here</small>}>
				<table className="tbl">
					<thead><tr><th>Report</th><th>Schedule</th><th className="num">Due</th><th className="num">Missing</th><th className="num">Late</th><th className="num">Gaps</th><th>Sent when nothing to report?</th><th>Owner</th><th>SLA (h)</th>{isAdmin && <th></th>}</tr></thead>
					<tbody>{h.byReport.map((r: any) => edit?.key === r.family_key ? (
						<tr key={r.family_key}>
							<td><b>{r.name}</b></td>
							<td><select value={edit.cadence} onChange={(e) => setEdit({ ...edit, cadence: e.target.value })}>{['', 'hourly', 'daily', 'weekly', 'monthly', 'irregular'].map((c) => <option key={c} value={c}>{c || 'learned'}</option>)}</select>
								{' '}<input type="time" value={edit.time} onChange={(e) => setEdit({ ...edit, time: e.target.value })} /></td>
							<td colSpan={4} className="small muted">Leave "learned" to keep the schedule found in the emails</td>
							<td><select value={edit.zero_silent} onChange={(e) => setEdit({ ...edit, zero_silent: e.target.value })}><option value="">not known</option><option value="no">always sent</option><option value="yes">not sent when nothing</option></select></td>
							<td><input value={edit.owner} onChange={(e) => setEdit({ ...edit, owner: e.target.value })} placeholder="person or team" /></td>
							<td><input type="number" value={edit.sla_hours} onChange={(e) => setEdit({ ...edit, sla_hours: e.target.value })} style={{ width: 60 }} /></td>
							<td className="nowrap"><button className="btn small primary" onClick={() => {
								const [hh, mm] = (edit.time || '').split(':').map(Number);
								save.mutate({ key: r.family_key, patch: { owner: edit.owner, sla_hours: edit.sla_hours, zero_silent: edit.zero_silent === '' ? null : edit.zero_silent === 'yes',
									schedule_override: edit.cadence ? { cadence: edit.cadence, hour: hh || 0, minute: mm || 0, dows: r.dows?.length ? r.dows : [1, 2, 3, 4, 5], per_day: 1, days_seen: 0 } : null } });
							}}>Save</button> <button className="btn small" onClick={() => setEdit(null)}>Cancel</button></td>
						</tr>) : (
						<tr key={r.family_key}>
							<td><Link to={`/reports/${encodeURIComponent(r.family_key)}`}>{r.name}</Link> <Cat c={r.category} /></td>
							<td className="small">{r.cadence} {r.cadence !== 'hourly' ? r.expected : ''}{r.cadence === 'weekly' && r.dows?.length ? ` ${DOW[r.dows[0]]}` : ''}{r.cadence === 'daily' && r.dows?.length < 7 ? ` (${r.dows.map((x: number) => DOW[x]).join(' ')})` : ''}</td>
							<td className="num">{n(r.due)}</td><td className="num">{r.missing ? <b className="red-t">{n(r.missing)}</b> : 0}</td><td className="num">{n(r.late)}</td><td className="num">{n(r.gaps)}</td>
							<td className="small">{r.zero_silent === true ? 'not sent' : r.zero_silent === false ? 'always sent' : <span className="muted">not known{r.quiet ? ` (${r.quiet} quiet days)` : ''}</span>}</td>
							<td className="small">{r.owner || <span className="muted">not set</span>}</td><td className="small">{r.sla_hours ?? '—'}</td>
							{isAdmin && <td><button className="btn small" onClick={() => setEdit({ key: r.family_key, owner: r.owner || '', sla_hours: r.sla_hours ?? '', zero_silent: r.zero_silent === true ? 'yes' : r.zero_silent === false ? 'no' : '', cadence: '', time: r.expected })}>Edit</button></td>}
						</tr>))}</tbody>
				</table>
			</Card>
		</>
	);
}

function Robots() {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['robots', from, to], queryFn: () => api(`/api/health/robots${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const r = q.data;
	return (
		<>
			<div className="stats">
				<Stat label="Trip Event Update robot stops" value={n(r.totals.robot_stops)} sub={`on ${n(r.totals.robot_days)} days`} />
				<Stat label="report error emails" value={n(r.totals.errors)} sub={`on ${n(r.totals.error_days)} days`} />
				<Stat label="reports that failed" value={n(r.byReport.length)} />
			</div>
			<div className="grid2">
				<Card title="Stops and errors a day"><DayBars data={r.daily} series={[{ key: 'robot_stops', label: 'robot stops', color: '#F00D69' }, { key: 'errors', label: 'error emails', color: '#0B1143' }]} height={150} /></Card>
				<Card title="Error types"><HBars rows={r.byType.map((t: any) => ({ label: t.label, value: t.n, sub: `${t.days} days` }))} color="#0B1143" /></Card>
			</div>
			<div className="grid2">
				<Card title="Reports that failed">
					<table className="tbl"><thead><tr><th>Report</th><th className="num">Errors</th><th className="num">Days</th><th>Last error</th></tr></thead>
						<tbody>{r.byReport.map((x: any) => <tr key={x.report}><td>{x.report}</td><td className="num">{n(x.n)}</td><td className="num">{n(x.days)}</td><td className="small">{x.last_error}<div className="muted">{dt(x.last_at)}</div></td></tr>)}</tbody></table>
				</Card>
				<Card title="Robot stops by hour of day"><HBars rows={r.hours.map((h: any) => ({ label: `${String(h.hour).padStart(2, '0')}:00`, value: h.n }))} color="#F00D69" /></Card>
			</div>
		</>
	);
}

function Mail() {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['mailhealth', from, to], queryFn: () => api(`/api/health/mail${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const m = q.data;
	return (
		<>
			<div className="grid2">
				<Card title="Addresses that bounce but are still on report lists">
					{m.bounces.length ? <table className="tbl"><thead><tr><th>Address</th><th className="num">Bounces</th><th>Since</th><th className="num">Report emails since</th><th>Still on</th></tr></thead>
						<tbody>{m.bounces.map((b: any) => <tr key={b.address}><td><b>{b.address}</b></td><td className="num">{n(b.bounces)}</td><td>{d(b.first_at)}</td><td className="num">{n(b.emails_after)}</td><td className="small">{(b.still_on || []).slice(0, 4).join('; ')}</td></tr>)}</tbody></table>
						: <div className="empty">No bounces</div>}
				</Card>
				<Card title="Out of office: alerts reaching people who are away">
					{m.away.length ? <table className="tbl"><thead><tr><th>Address</th><th className="num">Auto-replies</th><th>Last</th><th>Deputy</th></tr></thead>
						<tbody>{m.away.map((a: any) => <tr key={a.address}><td>{a.name || a.address}</td><td className="num">{n(a.replies)}</td><td>{d(a.last_at)}</td><td>{a.deputy || <Link to="/people">add one</Link>}</td></tr>)}</tbody></table>
						: <div className="empty">No out-of-office replies</div>}
					{m.leavers.length ? <><h4>Leavers still receiving reports</h4><table className="tbl"><tbody>{m.leavers.map((l: any) => <tr key={l.email}><td>{l.name}</td><td>{l.email}</td><td className="num">{n(l.emails)}</td><td>{d(l.last_day)}</td></tr>)}</tbody></table></> : null}
				</Card>
			</div>
			<div className="grid2">
				<Card title="Report emails a day per recipient" right={<small className="muted">names from People</small>}>
					<HBars rows={m.load.slice(0, 20).map((l: any) => ({ label: l.name ? `${l.name} (${l.address.split('@')[0]})` : l.address, value: l.per_day, sub: `${l.reports} reports`, color: l.per_day >= 150 ? '#e03131' : '#4C80FF' }))} />
				</Card>
				<Card title="Noisiest reports" right={<small className="muted">emails a day × recipients</small>}>
					<table className="tbl small"><thead><tr><th>Report</th><th className="num">A day</th><th className="num">Recipients</th><th className="num">Repeat %</th><th>Suggestion</th></tr></thead>
						<tbody>{m.noisy.map((x: any) => <tr key={x.key}><td>{x.name}</td><td className="num">{n(x.per_day)}</td><td className="num">{n(x.recipients)}</td><td className="num">{x.repeat_pct ?? '—'}</td><td>{x.suggestion}</td></tr>)}</tbody></table>
				</Card>
			</div>
		</>
	);
}

function Quality() {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['quality', from, to], queryFn: () => api(`/api/health/quality${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const r = q.data;
	return (
		<>
			<div className="stats">
				<Stat label="data quality score" value={`${r.score}%`} sub="share of report lines without problems" />
				<Stat label="lines with problems" value={n(r.problem_lines)} sub={`of ${n(r.lines)}`} />
				<Stat label="reports affected" value={n(r.reports.length)} />
			</div>
			<Card title="Reports with data problems" right={<small className="muted">placeholders such as "undefined", missing ETA inputs, impossible values, lists cut short</small>}>
				<table className="tbl"><thead><tr><th>Report</th><th className="num">Score</th><th className="num">Lines</th><th className="num">Placeholders</th><th className="num">ETA inputs missing</th><th className="num">Impossible</th><th className="num">Lists cut</th><th>Worst fields</th></tr></thead>
					<tbody>{r.reports.map((x: any) => <tr key={x.family_key}><td><Link to={`/reports/${encodeURIComponent(x.family_key)}`}>{x.name}</Link></td>
						<td className="num"><span className="pct-bar"><i style={{ width: `${x.score}%`, background: x.score < 70 ? '#e03131' : x.score < 90 ? '#f08c00' : '#2f9e44' }} /></span>{x.score}%</td>
						<td className="num">{n(x.lines)}</td><td className="num">{n(x.placeholder)}</td><td className="num">{n(x.eta_missing)}</td><td className="num">{n(x.impossible)}</td>
						<td className="num">{x.cut_emails ? `${n(x.cut_emails)} (${n(x.missing_lines)} lines)` : '—'}</td><td className="small">{x.top_fields.join('; ')}</td></tr>)}</tbody></table>
			</Card>
		</>
	);
}

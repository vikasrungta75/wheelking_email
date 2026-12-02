import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Card, Loading, ErrorBox, Tabs, Cat } from '../components/ui';
import { dt, n } from '../lib/format';
import { useMe } from '../App';

export default function Rules() {
	const [tab, setTab] = useState('reports');
	const q = useQuery({ queryKey: ['rules'], queryFn: () => api('/api/rules') });
	const open = q.data?.checks?.open || 0;
	return (
		<div className="page">
			<div className="page-h"><h1><span className="kw">Rules</span> the platform follows</h1></div>
			<p className="muted">Every report email is read twice. The <b>rules</b> below read it the moment it arrives: they recognise the kind of report, the team and person, and turn each table line into an item. Then the <b>AI</b> reads the same email, following the skills and knowledge in <Link to="/knowledge">Knowledge & Skills</Link>: it summarises it, rates it red, amber or green, and checks the rules. Where it disagrees, an <b>AI check</b> appears here with a suggested fix.</p>
			<Tabs value={tab} onChange={setTab} tabs={[
				{ key: 'reports', label: 'Report rules' }, { key: 'recognition', label: 'Recognising reports' }, { key: 'columns', label: 'Columns for repeat offenders' },
				{ key: 'alerts', label: 'Alert rules' }, { key: 'checks', label: <>AI checks{open ? <span className="badge">{open}</span> : null}</> }]} />
			{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
				<>
					{tab === 'reports' && <ReportRules />}
					{tab === 'recognition' && <Recognition data={q.data} />}
					{tab === 'columns' && <Columns data={q.data} />}
					{tab === 'alerts' && <AlertRules data={q.data} />}
					{tab === 'checks' && <Checks />}
				</>)}
		</div>
	);
}

const Saved = ({ m }: { m: any }) => (m.isSuccess ? <span className="ok">Saved</span> : m.error ? <span className="error inline">{m.error.message}</span> : null);

function useRulesSave() {
	const qc = useQueryClient();
	return useMutation({ mutationFn: (b: any) => api('/api/rules', { method: 'PUT', body: b }), onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }) });
}

function ReportRules() {
	const qc = useQueryClient();
	const me = useMe();
	const isAdmin = me.user.role === 'admin';
	const q = useQuery({ queryKey: ['catalogue'], queryFn: () => api('/api/catalogue') });
	const settings = useQuery({ queryKey: ['settings'], queryFn: () => api('/api/settings') });
	const [find, setFind] = useState('');
	const [kind, setKind] = useState('');
	const [edit, setEdit] = useState<any>(null);
	const save = useMutation({ mutationFn: (b: any) => api(`/api/catalogue/${encodeURIComponent(b.key)}`, { method: 'PATCH', body: b.patch }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['catalogue'] }); setEdit(null); } });
	const quick = useMutation({ mutationFn: (b: any) => api(`/api/catalogue/${encodeURIComponent(b.key)}`, { method: 'PATCH', body: b.patch }), onSuccess: () => qc.invalidateQueries({ queryKey: ['catalogue'] }) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const cats = q.data.categories;
	const defDays = settings.data?.settings.alerts.persistentDays || 7;
	const allReports = settings.data?.settings.alerts.allReports ?? true;
	const list = q.data.families.filter((f: any) => (!find || `${f.name} ${f.key}`.toLowerCase().includes(find.toLowerCase())) && (!kind || (kind === 'status' ? f.status_list : f.kind === kind)));
	return (
		<Card title={`${q.data.families.length} kinds of report email`} right={<div className="row" style={{ marginTop: 0 }}>
			<select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option><option value="exception">Exceptions</option><option value="kpi">Figures reports</option><option value="notice">Notices</option><option value="status">Status lists</option></select>
			<input placeholder="Find" value={find} onChange={(e) => setFind(e.target.value)} /></div>}>
			<ul className="small muted rules-help">
				<li><b>Kind</b>: <i>exception</i> = someone must act on each line (counted in persistent issues, repeat offenders and alerts); <i>kpi</i> = figures to read; <i>notice</i> = information.</li>
				<li><b>Identifying column</b>: what each line is about (order, probill, truck, T-Check). Without one, repeats cannot be counted.</li>
				<li><b>Status list</b>: a report expected to list the same item every day (idle trailers, available drivers). Its items are a state, not a repeated problem: left out of persistent issues, repeat offenders and stuck-item alerts unless asked for.</li>
				<li><b>Stuck after</b>: raise an alert when an item has been reported on this many days. Empty = the default ({defDays} days, Alert rules). {allReports ? 'Every exception report counts equally.' : 'Only reports with Alert ticked.'}</li>
				<li><b>AI reads</b>: the AI reads every email of this report too.</li>
			</ul>
			<div className="table-wrap" style={{ maxHeight: 900 }}>
				<table className="tbl">
					<thead><tr><th>Name</th><th>Group</th><th>Kind</th><th>Identifying column</th><th>Status list</th><th>Stuck after</th>{!allReports && <th>Alert</th>}<th>AI reads</th><th>On</th><th className="num">Emails</th>{isAdmin && <th />}</tr></thead>
					<tbody>{list.map((f: any) => edit?.key === f.key ? (
						<tr key={f.key} className="sel">
							<td><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /><textarea rows={2} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder="What it tells Wheel King" /><div className="small muted">{f.key}</div></td>
							<td><select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>{cats.map((c: any) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></td>
							<td><select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}><option value="exception">exception</option><option value="kpi">kpi</option><option value="notice">notice</option></select></td>
							<td><select value={edit.entity_column || ''} onChange={(e) => setEdit({ ...edit, entity_column: e.target.value })}><option value="">(none)</option>{(f.columns || []).map((c: string) => <option key={c}>{c}</option>)}</select></td>
							<td><input type="checkbox" checked={edit.status_list} onChange={(e) => setEdit({ ...edit, status_list: e.target.checked })} /></td>
							<td><input type="number" min={1} max={90} value={edit.stuck_days ?? ''} placeholder={String(defDays)} onChange={(e) => setEdit({ ...edit, stuck_days: e.target.value ? Number(e.target.value) : null })} style={{ width: 64 }} /></td>
							{!allReports && <td><input type="checkbox" checked={edit.alert} onChange={(e) => setEdit({ ...edit, alert: e.target.checked })} /></td>}
							<td><input type="checkbox" checked={edit.ai_read} onChange={(e) => setEdit({ ...edit, ai_read: e.target.checked })} /></td>
							<td><input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} /></td>
							<td className="num">{n(f.emails)}</td>
							<td className="nowrap"><button className="btn small primary" onClick={() => save.mutate({ key: f.key, patch: { name: edit.name, description: edit.description, category: edit.category, kind: edit.kind, entity_column: edit.entity_column, alert: edit.alert, enabled: edit.enabled, status_list: edit.status_list, stuck_days: edit.stuck_days, ai_read: edit.ai_read } })}>Save</button> <button className="btn small" onClick={() => setEdit(null)}>Cancel</button></td>
						</tr>) : (
						<tr key={f.key}>
							<td><Link to={`/reports/${encodeURIComponent(f.key)}`}><b>{f.name}</b></Link>{['auto', 'auto-failed'].includes(f.source) && <span className="tag">new</span>}<div className="small muted">{f.description}</div></td>
							<td><Cat c={f.category} label={cats.find((c: any) => c.key === f.category)?.label} /></td><td>{f.kind}</td><td>{f.entity_column || '—'}</td>
							<td>{isAdmin ? <input type="checkbox" checked={f.status_list} onChange={(e) => quick.mutate({ key: f.key, patch: { status_list: e.target.checked } })} /> : f.status_list ? 'yes' : ''}</td>
							<td>{f.kind === 'exception' ? (f.stuck_days ? `${f.stuck_days} days` : <span className="muted">{defDays} days</span>) : '—'}</td>
							{!allReports && <td>{f.alert ? 'yes' : ''}</td>}
							<td>{f.ai_read ? 'yes' : 'no'}</td><td>{f.enabled ? 'yes' : 'off'}</td><td className="num">{n(f.emails)}</td>
							{isAdmin && <td><button className="btn small" onClick={() => setEdit({ ...f })}>Edit</button></td>}
						</tr>))}</tbody>
				</table>
			</div>
			<ErrorBox error={save.error || quick.error} />
		</Card>
	);
}

const lines = (xs: string[]) => (xs || []).join('\n');
const unlines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

function Recognition({ data }: { data: any }) {
	const me = useMe();
	const qc = useQueryClient();
	const isAdmin = me.user.role === 'admin';
	const [r, setR] = useState<any>(null);
	const [senders, setSenders] = useState('');
	useEffect(() => { setR({ ...data.rules, markers: lines(data.rules.systemMarkers), ids: lines(data.rules.identifyingColumns) }); setSenders(data.general.systemSenders.join(', ')); }, [data]);
	const save = useRulesSave();
	const saveSenders = useMutation({ mutationFn: () => api('/api/settings/general', { method: 'PATCH', body: { systemSenders: senders.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }) });
	const reset = useMutation({ mutationFn: () => api('/api/rules/reset', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }) });
	if (!r) return null;
	const move = (i: number, d: number) => { const g = [...r.groupRules]; const [x] = g.splice(i, 1); g.splice(i + d, 0, x); setR({ ...r, groupRules: g }); };
	const submit = () => save.mutate({ systemMarkers: unlines(r.markers), groupRules: r.groupRules, kpiPattern: r.kpiPattern, exceptionPattern: r.exceptionPattern, identifyingColumns: unlines(r.ids), ignoreKeys: r.ignoreKeys });
	return (
		<fieldset disabled={!isAdmin}>
			<div className="grid2">
				<div>
					<Card title="Which emails are system reports">
						<label>Senders (comma separated) <input value={senders} onChange={(e) => setSenders(e.target.value)} /></label>
						<div className="row"><button className="btn" onClick={() => saveSenders.mutate()}>Save senders</button><Saved m={saveSenders} /></div>
						<label>Or the end of the email contains one of these phrases (one per line)<textarea rows={3} value={r.markers} onChange={(e) => setR({ ...r, markers: e.target.value })} /></label>
					</Card>
					<Card title="Kind of a new report, from its name">
						<p className="small muted">Patterns are matched against the report name, ignoring case (regular expressions; | means "or").</p>
						<label>Exception (someone must act) when the subject says RESPONSE REQUIRED or the name matches<textarea rows={2} value={r.exceptionPattern} onChange={(e) => setR({ ...r, exceptionPattern: e.target.value })} /></label>
						<label>Figures report (kpi) when in the Performance group or the name matches<input value={r.kpiPattern} onChange={(e) => setR({ ...r, kpiPattern: e.target.value })} placeholder="(nothing extra)" /></label>
						<p className="small muted">Anything else is a notice. These apply to kinds of report seen for the first time; change existing ones under Report rules.</p>
					</Card>
					<Card title="Identifying column">
						<label>The first column whose name matches, in this order, identifies the item on each line (one pattern per line)<textarea rows={8} value={r.ids} onChange={(e) => setR({ ...r, ids: e.target.value })} /></label>
						<label>Values that are not items (totals) <input value={r.ignoreKeys} onChange={(e) => setR({ ...r, ignoreKeys: e.target.value })} /></label>
					</Card>
				</div>
				<div>
					<Card title="Group of a new report, from its name" right={<button className="btn small" onClick={() => setR({ ...r, groupRules: [...r.groupRules, { pattern: '', group: 'other' }] })}>+ Rule</button>}>
						<p className="small muted">Checked from the top; the first match wins. Anything that matches nothing goes to Other.</p>
						<table className="tbl small"><thead><tr><th>Name matches</th><th>Group</th><th /></tr></thead>
							<tbody>{r.groupRules.map((g: any, i: number) => (
								<tr key={i}>
									<td><textarea rows={2} value={g.pattern} onChange={(e) => { const x = [...r.groupRules]; x[i] = { ...g, pattern: e.target.value }; setR({ ...r, groupRules: x }); }} /></td>
									<td><select value={g.group} onChange={(e) => { const x = [...r.groupRules]; x[i] = { ...g, group: e.target.value }; setR({ ...r, groupRules: x }); }}>{data.categories.map((c: any) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></td>
									<td className="nowrap"><button className="btn small" disabled={i === 0} onClick={() => move(i, -1)}>Up</button> <button className="btn small" disabled={i === r.groupRules.length - 1} onClick={() => move(i, 1)}>Down</button> <button className="link small danger" onClick={() => setR({ ...r, groupRules: r.groupRules.filter((_: any, j: number) => j !== i) })}>Remove</button></td>
								</tr>))}</tbody></table>
					</Card>
				</div>
			</div>
			<div className="row">
				<button className="btn primary" onClick={submit} disabled={save.isPending}>Save rules</button><Saved m={save} />
				<button className="link small" onClick={() => confirm('Put back the rules Ravity prepared?') && reset.mutate()}>Restore Ravity's rules</button>
			</div>
		</fieldset>
	);
}

const DIMS: [string, string, string][] = [
	['truck', 'Truck', 'Truck No, Unit No …'], ['trailer', 'Trailer', ''], ['driver', 'Driver', 'a leading driver code "6077 - " is removed'], ['customer', 'Customer', ''],
	['location', 'Location', ''], ['person', 'Dispatcher or person', 'used when the subject names no person'],
];

function Columns({ data }: { data: any }) {
	const me = useMe();
	const qc = useQueryClient();
	const isAdmin = me.user.role === 'admin';
	const [d, setD] = useState<Record<string, string>>({});
	const [ph, setPh] = useState('');
	useEffect(() => { setD(Object.fromEntries(Object.entries(data.rules.dimensions).map(([k, v]: any) => [k, v.join(', ')]))); setPh(data.rules.placeholderValues || ''); }, [data]);
	const save = useRulesSave();
	const reapply = useMutation({ mutationFn: () => api('/api/rules/reapply', { method: 'POST' }), onSuccess: () => qc.invalidateQueries() });
	return (
		<Card title="Which columns hold the truck, driver, customer …">
			<p className="small muted">Repeat offenders counts each truck, trailer, driver, customer, location and dispatcher across every exception report. Each report names its columns differently, so list every column name that holds it, most reliable first (comma separated, exact names as in the report tables). Saving re-applies them to every stored line.</p>
			<fieldset disabled={!isAdmin}>
				{DIMS.map(([k, label, hint]) => <label key={k}>{label} {hint && <small className="muted">({hint})</small>}<input value={d[k] || ''} onChange={(e) => setD({ ...d, [k]: e.target.value })} /></label>)}
				<label>Placeholder values in the TMS, not counted as a real truck, driver … <small className="muted">(pattern, ignoring case; e.g. DUMMY TRUCK, FAKE FAKE)</small><input value={ph} onChange={(e) => setPh(e.target.value)} /></label>
				<div className="row">
					<button className="btn primary" disabled={save.isPending} onClick={() => save.mutate({ placeholderValues: ph, dimensions: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.split(',').map((x) => x.trim()).filter(Boolean)])) })}>{save.isPending ? 'Saving and re-applying…' : 'Save'}</button>
					<Saved m={save} />{save.data?.reapplied ? <span className="small muted">{n(save.data.reapplied)} lines updated</span> : null}
					<button className="btn" disabled={reapply.isPending} onClick={() => reapply.mutate()}>{reapply.isPending ? 'Applying…' : 'Apply again to all stored lines'}</button>
					{reapply.data && <span className="small muted">{n(reapply.data.reapplied)} lines</span>}
				</div>
			</fieldset>
		</Card>
	);
}

function AlertRules({ data }: { data: any }) {
	const me = useMe();
	const qc = useQueryClient();
	const isAdmin = me.user.role === 'admin';
	const [a, setA] = useState({ ...data.alerts, words: data.alerts.watchWords.join(', ') });
	const save = useMutation({ mutationFn: (b: any) => api('/api/settings/alerts', { method: 'PATCH', body: b }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['rules'] }); qc.invalidateQueries({ queryKey: ['settings'] }); } });
	const check = useMutation({ mutationFn: () => api('/api/data/run', { method: 'POST' }) });
	return (
		<div className="grid2">
			<Card title="Stuck items">
				<fieldset disabled={!isAdmin}>
					<label>An item is stuck once it has been reported on <input type="number" min={2} max={60} value={a.persistentDays} onChange={(e) => setA({ ...a, persistentDays: Number(e.target.value) })} style={{ width: 70, display: 'inline' }} /> days <small className="muted">(each report can have its own number under Report rules)</small></label>
					<label className="inline"><input type="checkbox" checked={a.allReports} onChange={(e) => setA({ ...a, allReports: e.target.checked })} /> Every exception report counts equally (otherwise only reports with Alert ticked)</label>
					<label className="inline"><input type="checkbox" checked={a.skipStatusLists} onChange={(e) => setA({ ...a, skipStatusLists: e.target.checked })} /> Leave out status lists</label>
					<label className="inline"><input type="checkbox" checked={a.groupByReport} onChange={(e) => setA({ ...a, groupByReport: e.target.checked })} /> One alert per report per day listing the items (otherwise one alert per item)</label>
				</fieldset>
			</Card>
			<Card title="Other alerts">
				<fieldset disabled={!isAdmin}>
					<label>A report has <input type="number" step="0.5" min={1.2} value={a.spikeFactor} onChange={(e) => setA({ ...a, spikeFactor: Number(e.target.value) })} style={{ width: 70, display: 'inline' }} /> times its usual daily lines, and at least <input type="number" min={1} value={a.spikeMin} onChange={(e) => setA({ ...a, spikeMin: Number(e.target.value) })} style={{ width: 70, display: 'inline' }} /></label>
					<label>A daily report has not arrived for <input type="number" min={6} value={a.silentHours} onChange={(e) => setA({ ...a, silentHours: Number(e.target.value) })} style={{ width: 70, display: 'inline' }} /> hours</label>
					<label className="inline"><input type="checkbox" checked={a.redThreads} onChange={(e) => setA({ ...a, redThreads: e.target.checked })} /> A conversation is rated red</label>
					<p className="small muted">The AI also raises one alert per report per day when it rates a report email red.</p>
					<label>Watch-words in people's email (comma separated)<textarea rows={3} value={a.words} onChange={(e) => setA({ ...a, words: e.target.value })} /></label>
				</fieldset>
			</Card>
			{isAdmin && <div className="row">
				<button className="btn primary" onClick={() => save.mutate({ persistentDays: a.persistentDays, allReports: a.allReports, skipStatusLists: a.skipStatusLists, groupByReport: a.groupByReport, spikeFactor: a.spikeFactor, spikeMin: a.spikeMin, silentHours: a.silentHours, redThreads: a.redThreads, watchWords: a.words.split(',').map((x: string) => x.trim()).filter(Boolean) })}>Save alert rules</button>
				<Saved m={save} />
				<button className="btn" onClick={() => check.mutate()} disabled={check.isPending}>{check.isPending ? 'Checking…' : 'Check alerts now'}</button>
				{check.data && <span className="small muted">{n(check.data.alerts)} new alert(s)</span>}
			</div>}
		</div>
	);
}

const CHECK_LABEL: Record<string, string> = {
	line_count: 'Line count differs', column_names: 'Column names', identifying_column: 'Identifying column', team: 'Team in the subject', person: 'Person in the subject',
	report_kind: 'Different kind of report', no_lines: 'Rules found no lines',
};

function Checks() {
	const me = useMe();
	const qc = useQueryClient();
	const isAdmin = me.user.role === 'admin';
	const [status, setStatus] = useState('open');
	const q = useQuery({ queryKey: ['ai-checks', status], queryFn: () => api(`/api/rules/checks?status=${status}`) });
	const act = useMutation({ mutationFn: (x: { id: number; action: string }) => api(`/api/rules/checks/${x.id}/${x.action}`, { method: 'POST' }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['ai-checks'] }); qc.invalidateQueries({ queryKey: ['rules'] }); qc.invalidateQueries({ queryKey: ['catalogue'] }); } });
	return (
		<Card title="Where the AI disagrees with the rules" right={<select value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="done">Resolved</option><option value="all">All</option></select>}>
			<p className="small muted"><b>Accept</b> applies the AI's suggestion to the report rules (column names or identifying column; stored lines are updated). <b>Dismiss</b> means the rules are right: the same kind of check is not raised again for that report. Other checks (line counts, team or person in the subject) show where a rule may need changing under Recognising reports.</p>
			{q.isLoading ? <Loading /> : !q.data.length ? <div className="empty">{status === 'open' ? 'No open checks. Checks appear once the AI has read report emails (Settings → AI).' : 'None'}</div> : (
				<table className="tbl">
					<thead><tr><th>Report</th><th>Check</th><th>What the AI saw</th><th className="num">Times</th><th>Last seen</th><th /></tr></thead>
					<tbody>{q.data.map((c: any) => (
						<tr key={c.id}>
							<td>{c.family_key ? <Link to={`/reports/${encodeURIComponent(c.family_key)}`}>{c.family_name || c.family_key}</Link> : '—'}</td>
							<td>{CHECK_LABEL[c.kind] || c.kind}</td>
							<td className="small">{c.detail}{c.message_id && <> · <Link to={`/messages/${c.message_id}`}>example email</Link></>}</td>
							<td className="num">{n(c.occurrences)}</td><td className="small">{dt(c.last_seen)}</td>
							<td className="nowrap">{c.resolved_at ? <span className="small muted">{c.resolution} by {c.resolved_by}</span> : isAdmin && <>
								{c.suggestion && <button className="btn small primary" onClick={() => act.mutate({ id: c.id, action: 'accept' })}>Accept</button>}{' '}
								<button className="btn small" onClick={() => act.mutate({ id: c.id, action: 'dismiss' })}>Dismiss</button></>}</td>
						</tr>))}</tbody>
				</table>)}
			<ErrorBox error={act.error} />
		</Card>
	);
}

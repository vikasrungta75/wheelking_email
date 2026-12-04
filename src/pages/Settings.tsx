import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Loading, ErrorBox, Tabs } from '../components/ui';
import { dt, n, ago } from '../lib/format';
import { useMe } from '../App';
import { Link } from 'react-router-dom';

export default function Settings() {
	const me = useMe();
	const [tab, setTab] = useState('ai');
	const q = useQuery({ queryKey: ['settings'], queryFn: () => api('/api/settings') });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const admin = me.user.role === 'admin';
	return (
		<div className="page">
			<div className="page-h"><h1>Settings</h1></div>
			{!admin && <p className="muted">Only administrators can change settings.</p>}
			<Tabs value={tab} onChange={setTab} tabs={[
				{ key: 'ai', label: 'AI' }, { key: 'mail', label: 'Mailboxes' }, { key: 'alerts', label: 'Daily briefing' }, { key: 'data', label: 'Data' },
				...(admin ? [{ key: 'users', label: 'Users' }, { key: 'audit', label: 'Audit log' }] : []), { key: 'general', label: 'General' }]} />
			{tab === 'ai' && <AiTab s={q.data} admin={admin} />}
			{tab === 'mail' && <MailTab s={q.data.settings} admin={admin} />}
			{tab === 'alerts' && <AlertsTab s={q.data.settings} admin={admin} />}
			{tab === 'data' && <DataTab admin={admin} />}
			{tab === 'users' && <UsersTab />}
			{tab === 'audit' && <AuditTab />}
			{tab === 'general' && <GeneralTab s={q.data.settings} admin={admin} />}
		</div>
	);
}

function useSave(group: string) {
	const qc = useQueryClient();
	return useMutation({ mutationFn: (b: any) => api(`/api/settings/${group}`, { method: 'PATCH', body: b }), onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }) });
}
const Saved = ({ m }: { m: any }) => (m.isSuccess ? <span className="ok">Saved</span> : m.error ? <span className="error inline">{m.error.message}</span> : null);

function AiTab({ s, admin }: { s: any; admin: boolean }) {
	const ai = s.settings.ai;
	const [f, setF] = useState({ ...ai, anthropicKey: '', geminiKey: '' });
	const [models, setModels] = useState<any[] | null>(null);
	const save = useSave('ai');
	const qc = useQueryClient();
	const test = useMutation({ mutationFn: (provider?: string) => api('/api/settings/ai/test', { body: { provider } }) });
	const load = useMutation({ mutationFn: () => api('/api/settings/ai/models', { body: { provider: f.provider, key: f.provider === 'anthropic' ? f.anthropicKey : f.geminiKey } }), onSuccess: (r: any) => setModels(r.models) });
	const readNow = useMutation({ mutationFn: (b: any) => api('/api/data/read-reports', { body: b }), onSuccess: () => qc.invalidateQueries({ queryKey: ['status'] }) });
	useEffect(() => setModels(null), [f.provider]);
	const presets = f.provider === 'rules' ? [] : s.presets[f.provider];
	const options = models || presets;
	const fbOptions = f.fallbackProvider === 'none' ? [] : s.presets[f.fallbackProvider] || [];
	const usage = useQuery({ queryKey: ['status'], queryFn: () => api('/api/data/status') });
	const today = (usage.data?.usage || []).filter((u: any) => u.day === new Date().toISOString().slice(0, 10)).reduce((x: number, u: any) => x + u.calls, 0);
	const c = usage.data?.counts;
	const keyField = (p: 'anthropic' | 'gemini') => {
		const has = p === 'anthropic' ? s.settings.ai.hasAnthropicKey : s.settings.ai.hasGeminiKey;
		const k = p === 'anthropic' ? 'anthropicKey' : 'geminiKey';
		return <label>{p === 'anthropic' ? 'Claude (Anthropic)' : 'Gemini (Google)'} API key {has && <small className="ok">saved</small>}
			<input type="password" autoComplete="off" placeholder={has ? 'Leave empty to keep the saved key' : p === 'anthropic' ? 'sk-ant-…' : 'AIza…'} value={(f as any)[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
	};
	return (
		<div className="grid2">
			<div>
				<Card title="Main AI and model">
					<fieldset disabled={!admin}>
						<div className="radio-row">
							{[['anthropic', 'Claude (Anthropic)'], ['gemini', 'Gemini (Google)'], ['rules', 'Rules only (no AI)']].map(([k, l]) => <label key={k} className={`radio ${f.provider === k ? 'on' : ''}`}><input type="radio" checked={f.provider === k} onChange={() => setF({ ...f, provider: k, model: k === 'rules' ? f.model : s.presets[k][0].id, fallbackProvider: k === 'gemini' ? 'anthropic' : k === 'anthropic' ? 'gemini' : f.fallbackProvider, fallbackModel: k === 'gemini' ? s.presets.anthropic[0].id : k === 'anthropic' ? s.presets.gemini[0].id : f.fallbackModel })} /> {l}</label>)}
						</div>
						{f.provider !== 'rules' && <>
							{keyField(f.provider)}
							<label>Model for reading conversations and report emails
								<div className="row"><select value={options.some((m: any) => m.id === f.model) ? f.model : '__custom'} onChange={(e) => e.target.value !== '__custom' && setF({ ...f, model: e.target.value })}>
									{options.map((m: any) => <option key={m.id} value={m.id}>{m.label}{m.note ? ` — ${m.note}` : ''}</option>)}<option value="__custom">Other (type the model ID)</option></select>
									<button type="button" className="btn small" onClick={() => load.mutate()} disabled={load.isPending}>{load.isPending ? 'Loading…' : 'Load models from provider'}</button></div>
								<input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} placeholder="model ID" /></label>
							<label>Model for report emails only <small className="muted">(empty = same model)</small>
								<select value={f.reportModel} onChange={(e) => setF({ ...f, reportModel: e.target.value })}><option value="">Same as above</option>{options.map((m: any) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
							<label>Model for the daily briefing <small className="muted">(empty = same model)</small>
								<select value={f.digestModel} onChange={(e) => setF({ ...f, digestModel: e.target.value })}><option value="">Same as above</option>{options.map((m: any) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
						</>}
					</fieldset>
				</Card>
				{f.provider !== 'rules' && <Card title="Backup AI">
					<fieldset disabled={!admin}>
						<p className="small muted">Used automatically when the main AI is down, busy, out of credit or rejects its key. The calls it makes are shown in the usage table with its name.</p>
						<div className="radio-row">
							{[[f.provider === 'anthropic' ? 'gemini' : 'anthropic', f.provider === 'anthropic' ? 'Gemini (Google)' : 'Claude (Anthropic)'], ['none', 'No backup']].map(([k, l]) => <label key={k} className={`radio ${f.fallbackProvider === k ? 'on' : ''}`}><input type="radio" checked={f.fallbackProvider === k} onChange={() => setF({ ...f, fallbackProvider: k, fallbackModel: k === 'none' ? '' : s.presets[k][0].id })} /> {l}</label>)}
						</div>
						{f.fallbackProvider !== 'none' && <>
							{keyField(f.fallbackProvider)}
							<label>Backup model <select value={fbOptions.some((m: any) => m.id === f.fallbackModel) ? f.fallbackModel : '__custom'} onChange={(e) => e.target.value !== '__custom' && setF({ ...f, fallbackModel: e.target.value })}>
								{fbOptions.map((m: any) => <option key={m.id} value={m.id}>{m.label}</option>)}<option value="__custom">Other</option></select>
								<input value={f.fallbackModel} onChange={(e) => setF({ ...f, fallbackModel: e.target.value })} /></label>
						</>}
					</fieldset>
				</Card>}
				<Card title="What the AI does">
					<fieldset disabled={!admin}>
						<label className="inline"><input type="checkbox" checked={f.readReports} onChange={(e) => setF({ ...f, readReports: e.target.checked })} /> Read every report email</label>
						<label>When loading or catching up, read report emails from the last <input type="number" min={0} max={90} value={f.readBackDays} onChange={(e) => setF({ ...f, readBackDays: Number(e.target.value) })} style={{ width: 70, display: 'inline' }} /> days before the newest email <small className="muted">(older ones are left to the rules, to keep the cost down)</small></label>
						<label>Read <input type="number" min={1} max={8} value={f.concurrency} onChange={(e) => setF({ ...f, concurrency: Number(e.target.value) })} style={{ width: 60, display: 'inline' }} /> emails at a time</label>
						<label className="inline"><input type="checkbox" checked={f.analyseThreads} onChange={(e) => setF({ ...f, analyseThreads: e.target.checked })} /> Analyse conversations</label>
						<label className="inline"><input type="checkbox" checked={f.describeNewReports} onChange={(e) => setF({ ...f, describeNewReports: e.target.checked })} /> Name new kinds of report</label>
						<label>Most AI calls a day <input type="number" min={0} value={f.dailyCallCap} onChange={(e) => setF({ ...f, dailyCallCap: Number(e.target.value) })} style={{ width: 120, display: 'inline' }} /> <small className="muted">{n(today)} used today</small></label>
						<div className="row">
							<button className="btn primary" onClick={() => save.mutate({ provider: f.provider, model: f.model, digestModel: f.digestModel, reportModel: f.reportModel, anthropicKey: f.anthropicKey, geminiKey: f.geminiKey, analyseThreads: f.analyseThreads, describeNewReports: f.describeNewReports, dailyCallCap: f.dailyCallCap, readReports: f.readReports, readBackDays: f.readBackDays, concurrency: f.concurrency, fallbackProvider: f.fallbackProvider, fallbackModel: f.fallbackModel })}>Save</button>
							{f.provider !== 'rules' && <button className="btn" onClick={() => test.mutate(undefined)} disabled={test.isPending}>Test main AI</button>}
							{f.provider !== 'rules' && f.fallbackProvider !== 'none' && <button className="btn" onClick={() => test.mutate(f.fallbackProvider)} disabled={test.isPending}>Test backup AI</button>}
							<Saved m={save} />
						</div>
						<p className="small muted">Test after saving.</p>
						{test.data && (test.data.ok ? <div className="ok">Works: {test.data.model} answered "{test.data.reply}"</div> : <div className="error">{test.data.error}</div>)}
						<ErrorBox error={load.error} />
					</fieldset>
				</Card>
			</div>
			<div>
				<Card title="Report emails read by the AI">
					{c ? <dl className="kv">
						<dt>Read</dt><dd>{n(c.ai_done)} by the AI, {n(c.ai_cached)} reused (same email as one already read)</dd>
						<dt>Waiting</dt><dd>{n(c.ai_pending)}</dd><dt>Left to the rules</dt><dd>{n(c.ai_skipped)} (older than the read-back window, or AI reading off)</dd>
						<dt>Failed</dt><dd>{n(c.ai_failed)}</dd><dt>Last 24 hours</dt><dd>{n(c.reports_last_day)} report emails</dd>
					</dl> : <Loading />}
					{admin && <div className="row">
						<button className="btn" disabled={readNow.isPending} onClick={() => readNow.mutate({})}>{readNow.isPending ? 'Reading…' : 'Read waiting emails now'}</button>
						{c?.ai_failed > 0 && <button className="btn" onClick={() => readNow.mutate({ retryFailed: true })}>Try failed ones again</button>}
						<button className="btn" onClick={() => { const d = prompt('Also read report emails left to the rules since (YYYY-MM-DD). Each one is an AI call.'); if (d) readNow.mutate({ since: d }); }}>Read older emails too…</button>
					</div>}
					{readNow.data && <div className="small ok">{n(readNow.data.read)} read, {n(readNow.data.cached)} reused, {n(readNow.data.left)} still waiting</div>}
					<ErrorBox error={readNow.error} />
				</Card>
				<Card title="How the AI is used">
					<ul className="small">
						<li><b>Report emails</b> (about 770 a day from reports@): the rules read each one first (instantly, free); then the AI reads it with the skill <i>How to read a report email</i> and the knowledge documents, writes a summary and a red/amber/green rating, and checks the rules (<Link to="/rules">Rules → AI checks</Link>). An email identical to one already read reuses that reading. About 600 AI calls a day on the sample volume.</li>
						<li><b>Conversations</b> (people's email): each read once, and again when a new message arrives.</li>
						<li><b>New kinds of report</b> are named by the AI once. <b>The daily briefing</b>: one call a day.</li>
						<li>Card, bank, ID and password details are removed before any text is sent (SOW Schedule 3). Both providers are called on paid API terms that do not train on the data.</li>
					</ul>
					{s.aiStatus.pausedUntil && <div className="error">{Object.entries(s.aiStatus.paused || {}).map(([k, v]: any) => `${k === 'anthropic' ? 'Claude' : 'Gemini'} paused until ${dt(v.until)}: ${v.error}`).join(' · ')}</div>}
					{s.aiStatus.lastFallback && <div className="small muted">Backup last used {s.aiStatus.lastFallback}</div>}
					<h4>AI use, last 30 days</h4>
					<table className="tbl small"><thead><tr><th>Day</th><th>Model</th><th>For</th><th className="num">Calls</th><th className="num">Tokens in / out</th></tr></thead>
						<tbody>{(usage.data?.usage || []).slice(0, 40).map((u: any, i: number) => <tr key={i}><td>{u.day}</td><td>{u.model}</td><td>{u.purpose}</td><td className="num">{u.calls}</td><td className="num">{n(u.input_tokens)} / {n(u.output_tokens)}</td></tr>)}</tbody></table>
				</Card>
			</div>
		</div>
	);
}

function MailTab({ s, admin }: { s: any; admin: boolean }) {
	const qc = useQueryClient();
	const mb = useQuery({ queryKey: ['mailboxes'], queryFn: () => api('/api/mailboxes') });
	const [ms, setMs] = useState({ ...s.microsoft, clientSecret: '' });
	const [sync, setSync] = useState({ ...s.sync });
	const [addr, setAddr] = useState('');
	const saveMs = useSave('microsoft');
	const saveSync = useSave('sync');
	const [tests, setTests] = useState<Record<number, any>>({});
	const refresh = () => qc.invalidateQueries({ queryKey: ['mailboxes'] });
	const add = useMutation({ mutationFn: () => api('/api/mailboxes', { body: { address: addr } }), onSuccess: () => { setAddr(''); refresh(); } });
	const act = useMutation({ mutationFn: (x: { id: number; path: string; method?: string; body?: any }) => api(`/api/mailboxes/${x.id}${x.path}`, { method: x.method || 'POST', body: x.body }), onSuccess: refresh });
	const runNow = useMutation({ mutationFn: () => api('/api/data/run', { method: 'POST' }), onSuccess: refresh });
	return (
		<>
			<div className="grid2">
				<Card title="Microsoft 365 connection (read-only)">
					<p className="small muted">An app registration in Wheel King's Microsoft Entra ID with the <b>Mail.Read application permission</b> and admin consent, limited to the mailboxes below by an Exchange Online application access policy. See docs/MICROSOFT_365_SETUP.md. The platform only reads: it never sends, moves, flags or deletes mail.</p>
					<fieldset disabled={!admin}>
						<label>Tenant ID <input value={ms.tenantId} onChange={(e) => setMs({ ...ms, tenantId: e.target.value })} placeholder="00000000-0000-…" /></label>
						<label>Application (client) ID <input value={ms.clientId} onChange={(e) => setMs({ ...ms, clientId: e.target.value })} /></label>
						<label>Client secret {s.microsoft.hasClientSecret && <small className="ok">saved</small>}<input type="password" value={ms.clientSecret} onChange={(e) => setMs({ ...ms, clientSecret: e.target.value })} placeholder={s.microsoft.hasClientSecret ? 'Leave empty to keep the saved secret' : ''} /></label>
						<div className="row"><button className="btn primary" onClick={() => saveMs.mutate({ tenantId: ms.tenantId.trim(), clientId: ms.clientId.trim(), clientSecret: ms.clientSecret })}>Save</button><Saved m={saveMs} /></div>
					</fieldset>
				</Card>
				<Card title="Reading mail">
					<fieldset disabled={!admin}>
						<label>Days of email to analyse, back from today (at most 90) <input type="number" min={1} max={90} value={sync.lookbackDays} onChange={(e) => setSync({ ...sync, lookbackDays: Number(e.target.value) })} style={{ width: 100 }} /></label>
						<p className="small muted">Applies when a mailbox is first read, or after "Read again from the start". Older mail is not read. To also remove older data already stored, use Settings → Data.</p>
						<label>Check for new mail every <input type="number" min={1} max={120} value={sync.intervalMinutes} onChange={(e) => setSync({ ...sync, intervalMinutes: Number(e.target.value) })} style={{ width: 80 }} /> minutes</label>
						<div className="row wrap"><span className="small muted">Folders read:</span>{['inbox', 'sentitems', 'archive'].map((x) => <label key={x} className="inline small"><input type="checkbox" checked={sync.folders.includes(x)} onChange={(e) => setSync({ ...sync, folders: e.target.checked ? [...sync.folders, x] : sync.folders.filter((y: string) => y !== x) })} /> {x === 'sentitems' ? 'Sent Items' : x[0].toUpperCase() + x.slice(1)}</label>)}</div>
						<div className="row"><button className="btn primary" onClick={() => saveSync.mutate({ lookbackDays: sync.lookbackDays, intervalMinutes: sync.intervalMinutes, folders: sync.folders })}>Save</button><Saved m={saveSync} /></div>
					</fieldset>
				</Card>
			</div>
			<Card title="Mailboxes" right={admin && <button className="btn" onClick={() => runNow.mutate()} disabled={runNow.isPending}>{runNow.isPending ? 'Reading…' : 'Read and analyse now'}</button>}>
				{!mb.data?.configured && <div className="warn-box">Microsoft 365 is not connected yet: mail can be loaded from exported CSV files under Data until it is.</div>}
				{mb.isLoading ? <Loading /> : (
					<table className="tbl">
						<thead><tr><th>Mailbox</th><th>On</th><th className="num">Emails stored</th><th>Oldest – newest</th><th>Last read</th><th>Status</th>{admin && <th />}</tr></thead>
						<tbody>{mb.data.mailboxes.map((m: any) => (
							<tr key={m.id}>
								<td><b>{m.address}</b></td><td>{m.enabled ? '✓' : 'off'}</td><td className="num">{n(m.messages)}</td>
								<td className="small">{m.oldest ? `${dt(m.oldest)} – ${dt(m.newest)}` : '—'}</td><td className="small">{ago(m.last_sync_at)}</td>
								<td className="small">{m.last_error ? <span className="error inline">{m.last_error}</span> : tests[m.id] ? (tests[m.id].ok ? <span className="ok">Readable: {n(tests[m.id].inbox)} in Inbox{tests[m.id].sent != null ? `, ${n(tests[m.id].sent)} in Sent` : ''}</span> : <span className="error inline">{tests[m.id].reason}</span>) : 'OK'}</td>
								{admin && <td className="nowrap">
									<button className="btn small" onClick={async () => setTests({ ...tests, [m.id]: await api(`/api/mailboxes/${m.id}/test`, { method: 'POST' }) })}>Test</button>{' '}
									<button className="btn small" onClick={() => act.mutate({ id: m.id, path: '', method: 'PATCH', body: { enabled: !m.enabled } })}>{m.enabled ? 'Turn off' : 'Turn on'}</button>{' '}
									<button className="btn small" onClick={() => confirm('Read this mailbox again from the start of the analysis window? Emails already stored are skipped.') && act.mutate({ id: m.id, path: '/reread' })}>Read again from the start</button>
								</td>}
							</tr>))}</tbody>
					</table>)}
				{admin && <div className="row"><input placeholder="another.mailbox@wheelkingtranshaul.com" value={addr} onChange={(e) => setAddr(e.target.value)} /><button className="btn" onClick={() => add.mutate()}>Add mailbox</button><ErrorBox error={add.error} /></div>}
				{runNow.data && <pre className="body small">{JSON.stringify(runNow.data, null, 1)}</pre>}
			</Card>
		</>
	);
}

function AlertsTab({ s, admin }: { s: any; admin: boolean }) {
	const [dg, setDg] = useState({ ...s.digest });
	const saveD = useSave('digest');
	return (
		<div className="grid2">
			<Card title="Daily briefing">
				<fieldset disabled={!admin}>
					<label className="inline"><input type="checkbox" checked={dg.enabled} onChange={(e) => setDg({ ...dg, enabled: e.target.checked })} /> Write a briefing each morning for the day before</label>
					<label>After <input type="number" min={0} max={23} value={dg.hour} onChange={(e) => setDg({ ...dg, hour: Number(e.target.value) })} style={{ width: 70, display: 'inline' }} />:00 ({s.general.timezone})</label>
					<div className="row"><button className="btn primary" onClick={() => saveD.mutate({ enabled: dg.enabled, hour: dg.hour })}>Save</button><Saved m={saveD} /></div>
				</fieldset>
				<p className="small muted">The briefing opens with <b>Focus today</b>: the 3 to 5 things to act on, ranked from robot failures, reports the AI rated red, items that have just become stuck, reports that got worse, rising repeat offenders and red customer conversations. It is shown in the app. Emailing it would need one extra Microsoft 365 permission (Mail.Send on one sender mailbox): an open question for Wheel King.</p>
			</Card>
			<Card title="Alert rules">
				<p className="small muted">Alert rules (stuck items, unusual increases, reports that stopped, watch-words) are on the <Link to="/rules">Rules</Link> page. The limits for system health, accountability and business health are below.</p>
			</Card>
			<HealthLimits s={s} admin={admin} />
		</div>
	);
}

const LIMITS: { k: string; label: string; unit?: string }[] = [
	{ k: 'lateToleranceMinutes', label: 'A report is late this long after its usual time', unit: 'minutes' },
	{ k: 'gapHours', label: 'An hourly report has a gap after', unit: 'hours' },
	{ k: 'batchMissing', label: 'Daily reports missing on one day that make a batch failure', unit: 'reports' },
	{ k: 'robotStopsPerDay', label: 'Robot stops in a day that raise an alert', unit: 'stops' },
	{ k: 'errorRepeatDays', label: 'A report failing on this many of the last 7 days raises an alert', unit: 'days' },
	{ k: 'recipientLoadMax', label: 'A recipient is overloaded above', unit: 'emails a day' },
	{ k: 'driftPct', label: 'Slow climb: change over 4 weeks against the 90 days before', unit: '%' },
	{ k: 'dqDropPoints', label: 'Data quality drop that raises an alert', unit: 'points' },
	{ k: 'pipelineRisingWeeks', label: 'Billing stage rising this many weeks running', unit: 'weeks' },
	{ k: 'top3Weeks', label: 'Person in the top 3 of a report this many weeks running', unit: 'weeks' },
	{ k: 'freeTimeHours', label: 'Free waiting time before detention', unit: 'hours' },
];

/** Limits for skills S02 to S19 (Settings → alerts group). */
function HealthLimits({ s, admin }: { s: any; admin: boolean }) {
	const [v, setV] = useState({ ...s.alerts, dropTrailerCustomers: (s.alerts.dropTrailerCustomers || []).join('\n'), yardAllowedCategories: (s.alerts.yardAllowedCategories || []).join('\n') });
	const save = useSave('alerts');
	const lines = (t: string) => t.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
	return (
		<Card title="Health and accountability limits">
			<fieldset disabled={!admin}>
				{LIMITS.map((l) => <label key={l.k} className="inline small" style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span>{l.label}</span><span className="nowrap"><input type="number" value={v[l.k] ?? ''} onChange={(e) => setV({ ...v, [l.k]: Number(e.target.value) })} style={{ width: 70 }} /> {l.unit}</span></label>)}
				<label className="small">Drop-trailer customers (left out of waiting time and detention), one per line<textarea rows={3} value={v.dropTrailerCustomers} onChange={(e) => setV({ ...v, dropTrailerCustomers: e.target.value })} /></label>
				<label className="small">Truck categories allowed to leave a yard without a trip, one per line<textarea rows={3} value={v.yardAllowedCategories} onChange={(e) => setV({ ...v, yardAllowedCategories: e.target.value })} /></label>
				<div className="row"><button className="btn primary" onClick={() => save.mutate({ ...Object.fromEntries(LIMITS.map((l) => [l.k, Number(v[l.k])])), dropTrailerCustomers: lines(v.dropTrailerCustomers), yardAllowedCategories: lines(v.yardAllowedCategories) })}>Save</button><Saved m={save} /></div>
			</fieldset>
			<p className="small muted">Defaults are a first guess from the sample emails; Wheel King to confirm (open questions in the skills).</p>
		</Card>
	);
}

function DataTab({ admin }: { admin: boolean }) {
	const qc = useQueryClient();
	const st = useQuery({ queryKey: ['status'], queryFn: () => api('/api/data/status'), refetchInterval: 15_000 });
	const imp = useQuery({ queryKey: ['import'], queryFn: () => api('/api/data/import'), refetchInterval: (q) => (q.state.data?.running ? 2000 : false) });
	const file = useRef<HTMLInputElement>(null);
	const [since, setSince] = useState('');
	const [tz, setTz] = useState('');
	const [keepAnalysis, setKeepAnalysis] = useState(true);
	const purge = useMutation({ mutationFn: () => api('/api/data/purge', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['status'] }) });
	const [before, setBefore] = useState('');
	const upload = useMutation({
		mutationFn: async () => {
			const f = file.current?.files?.[0];
			if (!f) throw new Error('Choose a CSV or ZIP file');
			return api(`/api/data/import${qs({ name: f.name, sinceDays: since, tz })}`, { raw: f });
		},
		onSuccess: () => qc.invalidateQueries({ queryKey: ['import'] }),
	});
	const del = useMutation({ mutationFn: (b: any) => api('/api/data/delete', { body: b }), onSuccess: () => qc.invalidateQueries() });
	const re = useMutation({ mutationFn: () => api('/api/data/reanalyse', { body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ['status'] }) });
	const c = st.data?.counts;
	const j = imp.data;
	return (
		<div className="grid2">
			<Card title="What is stored">
				{c ? <dl className="kv">
					<dt>Emails</dt><dd>{n(c.messages)} ({n(c.reports)} system reports; content removed from {n(c.purged)} older than the retention period)</dd><dt>Report table lines</dt><dd>{n(c.lines)}</dd>
					<dt>Conversations</dt><dd>{n(c.conversations)} ({n(c.waiting)} waiting for the AI)</dd><dt>Kinds of report</dt><dd>{n(c.families)} ({n(c.new_families)} new)</dd>
					<dt>Oldest / newest</dt><dd>{dt(c.oldest)} / {dt(c.newest)}</dd><dt>Database size</dt><dd>{c.db_size}</dd>
					<dt>Background work</dt><dd className="small">{st.data.worker.running ? 'running now' : `last run ${ago(st.data.worker.lastTick)}`}{st.data.worker.lastError ? ` · ${st.data.worker.lastError}` : ''}</dd>
				</dl> : <Loading />}
				{admin && <div className="row"><button className="btn" onClick={() => re.mutate()} disabled={re.isPending}>Analyse every conversation again</button>{re.data && <span className="ok">{n(re.data.queued)} queued</span>}</div>}
			</Card>
			{admin && <Card title="Load emails from exported files">
				<p className="small muted">CSV files in the export format (mailbox, folder, date, from_name, from_addr, to, cc, subject, attachments, body …), or a ZIP of them. Emails already stored are skipped. The time zone of the dates in the file is set in Settings → General (the sample exports are in UTC).</p>
				<input type="file" ref={file} accept=".csv,.zip" />
				<label>Only emails from the last <input type="number" min={0} value={since} onChange={(e) => setSince(e.target.value)} style={{ width: 80, display: 'inline' }} placeholder="all" /> days</label>
				<label>Time zone of the dates in this file <input value={tz} onChange={(e) => setTz(e.target.value)} placeholder="as in Settings → General" style={{ width: 220, display: 'inline' }} /></label>
				<div className="row"><button className="btn primary" onClick={() => upload.mutate()} disabled={upload.isPending || j?.running}>{upload.isPending ? 'Uploading…' : 'Load'}</button><ErrorBox error={upload.error} /></div>
				{j?.name && <div className="small">{j.running ? 'Loading' : 'Loaded'} {j.name}: {j.progress ? `${n(j.progress.read)} read, ${n(j.progress.stored)} stored, ${n(j.progress.duplicates)} already there, ${n(j.progress.rows)} table lines` : ''}{j.error && <span className="error inline"> {j.error}</span>}</div>}
			</Card>}
			{admin && <Card title="Delete emails from this app">
				<p className="small muted"><b>The mailboxes are never touched.</b> By default only the email content is removed and what was analysed from it (report lines, conversation analysis, counts and trends) is kept, as happens automatically after the retention period.</p>
				<label className="inline"><input type="checkbox" checked={keepAnalysis} onChange={(e) => setKeepAnalysis(e.target.checked)} /> Keep the analysis</label>
				<div className="row"><span>Emails sent before</span><input type="date" value={before} onChange={(e) => setBefore(e.target.value)} /><button className="btn" disabled={!before} onClick={() => confirm(`${keepAnalysis ? 'Remove the content of' : 'Delete, with their analysis,'} every stored email sent before ${before}?`) && del.mutate({ scope: 'before', before, keepAnalysis })}>Delete</button></div>
				<div className="row"><button className="btn danger" onClick={() => prompt('Type DELETE to remove every stored email, its analysis, the alerts and the briefings') === 'DELETE' && del.mutate({ scope: 'all', keepAnalysis: false })}>Delete everything and start again</button></div>
				{del.data && <span className="ok">{n(del.data.deleted)} emails {del.data.keptAnalysis ? 'emptied (analysis kept)' : 'deleted'}</span>}<ErrorBox error={del.error} />
				<GeneralRetention />
				<div className="row"><button className="btn" onClick={() => purge.mutate()} disabled={purge.isPending}>Apply the retention period now</button>{purge.data && <span className="ok">{n(purge.data.purged)} emails emptied</span>}</div>
			</Card>}
		</div>
	);
}

function GeneralRetention() {
	const q = useQuery({ queryKey: ['settings'], queryFn: () => api('/api/settings') });
	const [d, setD] = useState<number | null>(null);
	const save = useSave('retention');
	const v = d ?? q.data?.settings.retention.keepDays ?? 90;
	return (
		<div className="row"><span>Keep email content for</span><input type="number" min={1} max={90} value={v} onChange={(e) => setD(Number(e.target.value))} style={{ width: 80 }} /><span>days (at most 90), counted back from the newest email. Analysis and trends are kept for good.</span>
			<button className="btn" onClick={() => save.mutate({ keepDays: v })}>Save</button><Saved m={save} /></div>
	);
}

function UsersTab() {
	const qc = useQueryClient();
	const q = useQuery({ queryKey: ['users'], queryFn: () => api('/api/users') });
	const [u, setU] = useState({ email: '', name: '', password: '', role: 'viewer' });
	const add = useMutation({ mutationFn: () => api('/api/users', { body: u }), onSuccess: () => { setU({ email: '', name: '', password: '', role: 'viewer' }); qc.invalidateQueries({ queryKey: ['users'] }); } });
	const act = useMutation({ mutationFn: (x: { id: number; method: string; body?: any }) => api(`/api/users/${x.id}`, { method: x.method, body: x.body }), onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }) });
	return (
		<Card title="Users" right={<small className="muted">SOW: up to 25 named users</small>}>
			{q.isLoading ? <Loading /> : (
				<table className="tbl"><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Last sign-in</th><th /></tr></thead>
					<tbody>{q.data.map((x: any) => (
						<tr key={x.id}><td>{x.email}</td><td>{x.name}</td>
							<td><select value={x.role} onChange={(e) => act.mutate({ id: x.id, method: 'PATCH', body: { role: e.target.value } })}><option value="viewer">viewer</option><option value="admin">admin</option></select></td>
							<td className="small">{dt(x.last_login_at)}</td>
							<td className="nowrap"><button className="btn small" onClick={() => { const p = prompt('New password (10+ characters)'); if (p) act.mutate({ id: x.id, method: 'PATCH', body: { password: p } }); }}>Set password</button> <button className="btn small" onClick={() => confirm(`Remove ${x.email}?`) && act.mutate({ id: x.id, method: 'DELETE' })}>Remove</button></td></tr>))}</tbody></table>)}
			<div className="row wrap">
				<input placeholder="email" value={u.email} onChange={(e) => setU({ ...u, email: e.target.value })} /><input placeholder="name" value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} />
				<input placeholder="password (10+)" type="password" value={u.password} onChange={(e) => setU({ ...u, password: e.target.value })} />
				<select value={u.role} onChange={(e) => setU({ ...u, role: e.target.value })}><option value="viewer">viewer</option><option value="admin">admin</option></select>
				<button className="btn primary" onClick={() => add.mutate()}>Add user</button>
			</div>
			<ErrorBox error={add.error || act.error} />
		</Card>
	);
}

function AuditTab() {
	const q = useQuery({ queryKey: ['audit'], queryFn: () => api('/api/audit') });
	return <Card title="Audit log">{q.isLoading ? <Loading /> : <table className="tbl small"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead><tbody>{q.data.map((a: any) => <tr key={a.id}><td>{dt(a.at)}</td><td>{a.user_email || 'system'}</td><td>{a.action}</td><td>{a.detail}</td></tr>)}</tbody></table>}</Card>;
}

function GeneralTab({ s, admin }: { s: any; admin: boolean }) {
	const [g, setG] = useState({ ...s.general, domains: s.general.internalDomains.join(', '), senders: s.general.systemSenders.join(', ') });
	const save = useSave('general');
	return (
		<Card title="Organisation">
			<fieldset disabled={!admin}>
				<label>Name <input value={g.orgName} onChange={(e) => setG({ ...g, orgName: e.target.value })} /></label>
				<label>Time zone (days and hours are counted in it) <input value={g.timezone} onChange={(e) => setG({ ...g, timezone: e.target.value })} /></label>
				<label>Internal email domains <input value={g.domains} onChange={(e) => setG({ ...g, domains: e.target.value })} /></label>
				<label>Time zone of the dates in exported CSV files <small className="muted">(the sample exports are in UTC: their times are 4 hours ahead of the TMS times in the emails)</small><input value={g.importTimezone} onChange={(e) => setG({ ...g, importTimezone: e.target.value })} /></label>
				<p className="small muted">Senders of system reports are set on the <Link to="/rules">Rules</Link> page.</p>
				<div className="row"><button className="btn primary" onClick={() => save.mutate({ orgName: g.orgName, timezone: g.timezone, importTimezone: g.importTimezone.trim() || 'UTC', internalDomains: g.domains.split(',').map((x: string) => x.trim().toLowerCase()).filter(Boolean) })}>Save</button><Saved m={save} /></div>
			</fieldset>
		</Card>
	);
}

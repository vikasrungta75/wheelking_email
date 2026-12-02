import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Loading, ErrorBox, Tabs } from '../components/ui';
import { dt, n, ago } from '../lib/format';
import { useMe } from '../App';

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
				{ key: 'ai', label: 'AI' }, { key: 'mail', label: 'Mailboxes' }, { key: 'alerts', label: 'Alerts and briefing' }, { key: 'data', label: 'Data' },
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
	const test = useMutation({ mutationFn: () => api('/api/settings/ai/test', { method: 'POST' }) });
	const load = useMutation({ mutationFn: () => api('/api/settings/ai/models', { body: { provider: f.provider, key: f.provider === 'anthropic' ? f.anthropicKey : f.geminiKey } }), onSuccess: (r: any) => setModels(r.models) });
	useEffect(() => setModels(null), [f.provider]);
	const presets = f.provider === 'rules' ? [] : s.presets[f.provider];
	const options = models || presets;
	const usage = useQuery({ queryKey: ['status'], queryFn: () => api('/api/data/status') });
	const today = (usage.data?.usage || []).filter((u: any) => u.day === new Date().toISOString().slice(0, 10)).reduce((x: number, u: any) => x + u.calls, 0);
	return (
		<div className="grid2">
			<Card title="AI provider and model">
				<fieldset disabled={!admin}>
					<div className="radio-row">
						{[['anthropic', 'Claude (Anthropic)'], ['gemini', 'Gemini (Google)'], ['rules', 'Rules only (no AI)']].map(([k, l]) => <label key={k} className={`radio ${f.provider === k ? 'on' : ''}`}><input type="radio" checked={f.provider === k} onChange={() => setF({ ...f, provider: k, model: k === 'rules' ? f.model : s.presets[k][0].id })} /> {l}</label>)}
					</div>
					{f.provider !== 'rules' && <>
						<label>{f.provider === 'anthropic' ? 'Claude' : 'Gemini'} API key {(f.provider === 'anthropic' ? s.settings.ai.hasAnthropicKey : s.settings.ai.hasGeminiKey) && <small className="ok">saved</small>}
							<input type="password" autoComplete="off" placeholder={(f.provider === 'anthropic' ? s.settings.ai.hasAnthropicKey : s.settings.ai.hasGeminiKey) ? 'Leave empty to keep the saved key' : f.provider === 'anthropic' ? 'sk-ant-…' : 'AIza…'} value={f.provider === 'anthropic' ? f.anthropicKey : f.geminiKey} onChange={(e) => setF({ ...f, [f.provider === 'anthropic' ? 'anthropicKey' : 'geminiKey']: e.target.value })} /></label>
						<label>Model for reading conversations and naming new reports
							<div className="row"><select value={options.some((m: any) => m.id === f.model) ? f.model : '__custom'} onChange={(e) => e.target.value !== '__custom' && setF({ ...f, model: e.target.value })}>
								{options.map((m: any) => <option key={m.id} value={m.id}>{m.label}{m.note ? ` — ${m.note}` : ''}</option>)}<option value="__custom">Other (type the model ID)</option></select>
								<button type="button" className="btn small" onClick={() => load.mutate()} disabled={load.isPending}>{load.isPending ? 'Loading…' : 'Load models from provider'}</button></div>
							<input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} placeholder="model ID" /></label>
						<label>Model for the daily briefing <small className="muted">(empty = same model)</small>
							<select value={f.digestModel} onChange={(e) => setF({ ...f, digestModel: e.target.value })}><option value="">Same as above</option>{options.map((m: any) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
					</>}
					<label className="inline"><input type="checkbox" checked={f.analyseThreads} onChange={(e) => setF({ ...f, analyseThreads: e.target.checked })} /> Analyse conversations with the AI</label>
					<label className="inline"><input type="checkbox" checked={f.describeNewReports} onChange={(e) => setF({ ...f, describeNewReports: e.target.checked })} /> Name new kinds of report with the AI</label>
					<label>Most AI calls a day <input type="number" min={0} value={f.dailyCallCap} onChange={(e) => setF({ ...f, dailyCallCap: Number(e.target.value) })} style={{ width: 120 }} /> <small className="muted">{n(today)} used today</small></label>
					<div className="row">
						<button className="btn primary" onClick={() => save.mutate({ provider: f.provider, model: f.model, digestModel: f.digestModel, anthropicKey: f.anthropicKey, geminiKey: f.geminiKey, analyseThreads: f.analyseThreads, describeNewReports: f.describeNewReports, dailyCallCap: f.dailyCallCap })}>Save</button>
						{f.provider !== 'rules' && <button className="btn" onClick={() => test.mutate()} disabled={test.isPending}>{test.isPending ? 'Testing…' : 'Test (after saving)'}</button>}
						<Saved m={save} />
					</div>
					{test.data && (test.data.ok ? <div className="ok">Works: {test.data.model} answered "{test.data.reply}"</div> : <div className="error">{test.data.error}</div>)}
					<ErrorBox error={load.error} />
				</fieldset>
			</Card>
			<Card title="How the AI is used">
				<ul className="small">
					<li><b>System report emails</b> (about 770 a day from reports@) are read by rules, not the AI: no AI cost, and no limit on volume.</li>
					<li><b>Conversations</b> (people's email) are each read by the AI once, and again when a new message arrives.</li>
					<li><b>New kinds of report</b> are named by the AI once.</li>
					<li><b>The daily briefing</b>: one AI call a day.</li>
					<li>Card, bank, ID and password details are removed before any text is sent (SOW Schedule 3). Both providers are called on paid API terms that do not train on the data.</li>
				</ul>
				{s.aiStatus.pausedUntil && <div className="error">AI paused until {dt(s.aiStatus.pausedUntil)}: {s.aiStatus.lastError}</div>}
				<h4>AI use, last 30 days</h4>
				<table className="tbl small"><thead><tr><th>Day</th><th>Model</th><th>For</th><th className="num">Calls</th><th className="num">Tokens in / out</th></tr></thead>
					<tbody>{(usage.data?.usage || []).slice(0, 30).map((u: any, i: number) => <tr key={i}><td>{u.day}</td><td>{u.model}</td><td>{u.purpose}</td><td className="num">{u.calls}</td><td className="num">{n(u.input_tokens)} / {n(u.output_tokens)}</td></tr>)}</tbody></table>
			</Card>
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
						<label>Days of email to analyse, back from today <input type="number" min={1} max={365} value={sync.lookbackDays} onChange={(e) => setSync({ ...sync, lookbackDays: Number(e.target.value) })} style={{ width: 100 }} /></label>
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
	const [a, setA] = useState({ ...s.alerts, words: s.alerts.watchWords.join(', ') });
	const [dg, setDg] = useState({ ...s.digest });
	const save = useSave('alerts');
	const saveD = useSave('digest');
	return (
		<div className="grid2">
			<Card title="Alert rules">
				<fieldset disabled={!admin}>
					<label>An item stays in a report marked "alert" for <input type="number" min={2} max={60} value={a.persistentDays} onChange={(e) => setA({ ...a, persistentDays: Number(e.target.value) })} style={{ width: 70 }} /> days or more <small className="muted">(choose the reports in Knowledge & Skills → Report catalogue)</small></label>
					<label>A report has <input type="number" step="0.5" min={1.2} value={a.spikeFactor} onChange={(e) => setA({ ...a, spikeFactor: Number(e.target.value) })} style={{ width: 70 }} /> times its usual daily lines, and at least <input type="number" min={1} value={a.spikeMin} onChange={(e) => setA({ ...a, spikeMin: Number(e.target.value) })} style={{ width: 70 }} /></label>
					<label>A daily report has not arrived for <input type="number" min={6} value={a.silentHours} onChange={(e) => setA({ ...a, silentHours: Number(e.target.value) })} style={{ width: 70 }} /> hours</label>
					<label className="inline"><input type="checkbox" checked={a.redThreads} onChange={(e) => setA({ ...a, redThreads: e.target.checked })} /> A conversation is rated red</label>
					<label>Watch-words in people's email (comma separated)<textarea rows={3} value={a.words} onChange={(e) => setA({ ...a, words: e.target.value })} /></label>
					<div className="row"><button className="btn primary" onClick={() => save.mutate({ persistentDays: a.persistentDays, spikeFactor: a.spikeFactor, spikeMin: a.spikeMin, silentHours: a.silentHours, redThreads: a.redThreads, watchWords: a.words.split(',').map((x: string) => x.trim()).filter(Boolean) })}>Save</button><Saved m={save} /></div>
				</fieldset>
			</Card>
			<Card title="Daily briefing">
				<fieldset disabled={!admin}>
					<label className="inline"><input type="checkbox" checked={dg.enabled} onChange={(e) => setDg({ ...dg, enabled: e.target.checked })} /> Write a briefing each morning for the day before</label>
					<label>After <input type="number" min={0} max={23} value={dg.hour} onChange={(e) => setDg({ ...dg, hour: Number(e.target.value) })} style={{ width: 70 }} />:00 ({s.general.timezone})</label>
					<div className="row"><button className="btn primary" onClick={() => saveD.mutate({ enabled: dg.enabled, hour: dg.hour })}>Save</button><Saved m={saveD} /></div>
				</fieldset>
				<p className="small muted">The briefing is shown in the app. Emailing it would need permission to send mail, which this read-only setup does not have.</p>
			</Card>
		</div>
	);
}

function DataTab({ admin }: { admin: boolean }) {
	const qc = useQueryClient();
	const st = useQuery({ queryKey: ['status'], queryFn: () => api('/api/data/status'), refetchInterval: 15_000 });
	const imp = useQuery({ queryKey: ['import'], queryFn: () => api('/api/data/import'), refetchInterval: (q) => (q.state.data?.running ? 2000 : false) });
	const file = useRef<HTMLInputElement>(null);
	const [since, setSince] = useState('');
	const [before, setBefore] = useState('');
	const upload = useMutation({
		mutationFn: async () => {
			const f = file.current?.files?.[0];
			if (!f) throw new Error('Choose a CSV or ZIP file');
			return api(`/api/data/import${qs({ name: f.name, sinceDays: since })}`, { raw: f });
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
					<dt>Emails</dt><dd>{n(c.messages)} ({n(c.reports)} system reports)</dd><dt>Report table lines</dt><dd>{n(c.lines)}</dd>
					<dt>Conversations</dt><dd>{n(c.conversations)} ({n(c.waiting)} waiting for the AI)</dd><dt>Kinds of report</dt><dd>{n(c.families)} ({n(c.new_families)} new)</dd>
					<dt>Oldest / newest</dt><dd>{dt(c.oldest)} / {dt(c.newest)}</dd><dt>Database size</dt><dd>{c.db_size}</dd>
					<dt>Background work</dt><dd className="small">{st.data.worker.running ? 'running now' : `last run ${ago(st.data.worker.lastTick)}`}{st.data.worker.lastError ? ` · ${st.data.worker.lastError}` : ''}</dd>
				</dl> : <Loading />}
				{admin && <div className="row"><button className="btn" onClick={() => re.mutate()} disabled={re.isPending}>Analyse every conversation again</button>{re.data && <span className="ok">{n(re.data.queued)} queued</span>}</div>}
			</Card>
			{admin && <Card title="Load emails from exported files">
				<p className="small muted">CSV files in the export format (mailbox, folder, date, from_name, from_addr, to, cc, subject, attachments, body …), or a ZIP of them. Emails already stored are skipped. Dates are read as {`Wheel King time (Settings → General)`}.</p>
				<input type="file" ref={file} accept=".csv,.zip" />
				<label>Only emails from the last <input type="number" min={0} value={since} onChange={(e) => setSince(e.target.value)} style={{ width: 80 }} placeholder="all" /> days</label>
				<div className="row"><button className="btn primary" onClick={() => upload.mutate()} disabled={upload.isPending || j?.running}>{upload.isPending ? 'Uploading…' : 'Load'}</button><ErrorBox error={upload.error} /></div>
				{j?.name && <div className="small">{j.running ? 'Loading' : 'Loaded'} {j.name}: {j.progress ? `${n(j.progress.read)} read, ${n(j.progress.stored)} stored, ${n(j.progress.duplicates)} already there, ${n(j.progress.rows)} table lines` : ''}{j.error && <span className="error inline"> {j.error}</span>}</div>}
			</Card>}
			{admin && <Card title="Delete emails from this app">
				<p className="small muted">Removes stored emails and everything analysed from them in this app. <b>The mailboxes are never touched.</b></p>
				<div className="row"><span>Emails sent before</span><input type="date" value={before} onChange={(e) => setBefore(e.target.value)} /><button className="btn" disabled={!before} onClick={() => confirm(`Delete every stored email sent before ${before}?`) && del.mutate({ scope: 'before', before })}>Delete</button></div>
				<div className="row"><button className="btn danger" onClick={() => prompt('Type DELETE to remove every stored email, alert and briefing') === 'DELETE' && del.mutate({ scope: 'all' })}>Delete everything and start again</button></div>
				{del.data && <span className="ok">{n(del.data.deleted)} emails deleted</span>}<ErrorBox error={del.error} />
				<GeneralRetention />
			</Card>}
		</div>
	);
}

function GeneralRetention() {
	const q = useQuery({ queryKey: ['settings'], queryFn: () => api('/api/settings') });
	const [d, setD] = useState<number | null>(null);
	const save = useSave('retention');
	const v = d ?? q.data?.settings.retention.keepDays ?? 0;
	return (
		<div className="row"><span>Delete stored emails automatically after</span><input type="number" min={0} value={v} onChange={(e) => setD(Number(e.target.value))} style={{ width: 80 }} /><span>days (0 = keep)</span>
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
				<label>Senders of system reports (analysed by rules, not the AI) <input value={g.senders} onChange={(e) => setG({ ...g, senders: e.target.value })} /></label>
				<div className="row"><button className="btn primary" onClick={() => save.mutate({ orgName: g.orgName, timezone: g.timezone, internalDomains: g.domains.split(',').map((x: string) => x.trim().toLowerCase()).filter(Boolean), systemSenders: g.senders.split(',').map((x: string) => x.trim().toLowerCase()).filter(Boolean) })}>Save</button><Saved m={save} /></div>
			</fieldset>
		</Card>
	);
}

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Card, Title, Tabs, Loading, ErrorBox } from '../../components/ui';
import { useLookups } from '../../components/issues';
import { ago } from '../../lib/format';

type F = { path: string; label: string; type: 'number' | 'text' | 'bool' | 'list' | 'select' | 'secret' | 'textarea' | 'json' | 'multi'; options?: string[]; help?: string; step?: number };
const get = (o: any, p: string) => p.split('.').reduce((a, k) => a?.[k], o);
const setPath = (o: any, p: string, v: any) => { const ks = p.split('.'); const c = structuredClone(o); let x = c; for (const k of ks.slice(0, -1)) x = x[k] ||= {}; x[ks[ks.length - 1]] = v; return c; };

const GROUPS: Record<string, { title: string; help?: string; fields: F[] }> = {
	analysis: { title: 'Analysis', help: 'Emails from D and D-1 (or D only) are analysed; anything older is never picked up automatically.', fields: [
		{ path: 'intervalMinutes', label: 'Run every (minutes)', type: 'number' },
		{ path: 'windowDays', label: 'Analysis window (days, 1 or 2)', type: 'select', options: ['1', '2'] },
		{ path: 'confidenceThreshold', label: 'Confidence threshold (below goes to Needs review)', type: 'number', step: 0.05 },
		{ path: 'maxThreadTokens', label: 'Max thread context (tokens)', type: 'number' },
		{ path: 'concurrency', label: 'Conversations analysed in parallel', type: 'number' },
		{ path: 'folders', label: 'Folders read in each mailbox', type: 'list', help: 'inbox, sentitems, archive …' },
	] },
	general: { title: 'Organisation and time zone', fields: [{ path: 'orgName', label: 'Name', type: 'text' }, { path: 'timezone', label: 'Time zone (all "day" logic)', type: 'text', help: 'IANA name, e.g. America/Toronto (Ontario)' }] },
	ai: { title: 'AI model', help: 'Calls go to the base URL below, so a regional endpoint or gateway can be used for data residency. Both providers are used on terms that do not train on your data.', fields: [
		{ path: 'provider', label: 'Provider', type: 'select', options: ['anthropic', 'gemini', 'offline'] },
		{ path: 'model', label: 'Extraction model', type: 'text' },
		{ path: 'criticModel', label: 'Verification (critic) model', type: 'text' },
		{ path: 'fallbackProvider', label: 'Fallback provider (used when the main one fails)', type: 'select', options: ['none', 'anthropic', 'gemini'] },
		{ path: 'fallbackModel', label: 'Fallback extraction model', type: 'text' },
		{ path: 'fallbackCriticModel', label: 'Fallback critic model', type: 'text' },
		{ path: 'anthropicKey', label: 'Claude API key', type: 'secret' },
		{ path: 'geminiKey', label: 'Gemini API key', type: 'secret' },
		{ path: 'anthropicBaseUrl', label: 'Claude base URL', type: 'text' },
		{ path: 'geminiBaseUrl', label: 'Gemini base URL', type: 'text' },
		{ path: 'region', label: 'Data residency note', type: 'text' },
		{ path: 'dailyCallCap', label: 'Most AI calls a day', type: 'number' },
		{ path: 'prices', label: 'Prices per million tokens (US$)', type: 'json' },
	] },
	criticality: { title: 'Criticality and escalation', help: 'Definitions are written into the prompt. Escalation rules run after the model and raise one level; every escalation is logged on the issue. Key accounts are set on each customer in the knowledge base.', fields: [
		{ path: 'definitions', label: 'Definitions (meaning and examples per level)', type: 'json' },
		{ path: 'keyAccountRule', label: 'Raise for Key Accounts', type: 'bool' },
		{ path: 'repeatRule', label: 'Raise when the same customer, vehicle or party already has open issues', type: 'bool' },
		{ path: 'repeatOpenThreshold', label: '… this many open issues or more', type: 'number' },
		{ path: 'repeatLookbackDays', label: '… counting open issues with activity in the last N days', type: 'number' },
		{ path: 'followupRule', label: 'Raise on repeated follow-ups without resolution', type: 'bool' },
		{ path: 'followupThreshold', label: '… from this email number on the thread', type: 'number' },
	] },
	matrix: { title: 'Performance matrix', fields: [
		{ path: 'offenderThreshold', label: 'Repeat offender: issues in range', type: 'number' }, { path: 'customerThreshold', label: 'Repeat customer: issues in range', type: 'number' },
		{ path: 'vehicleThreshold', label: 'Repeat vehicle: issues in range', type: 'number' }, { path: 'recentMonths', label: 'Recent months compared with the rest', type: 'number' },
		{ path: 'improvingRatio', label: 'Improving if recent ≤ earlier ×', type: 'number', step: 0.05 }, { path: 'worseningRatio', label: 'Worsening if recent ≥ earlier ×', type: 'number', step: 0.05 },
	] },
	vehicles: { title: 'Equipment numbers', help: 'Which normalised identifiers count as equipment: trucks are written TRK-<number>, trailers TRL-<number>, VINs as 17 characters. Add a pattern to also accept plates or another numbering scheme.', fields: [{ path: 'patterns', label: 'Patterns (one per line)', type: 'list' }] },
	exclusions: { title: 'Exclusions', help: 'Emails matching any of these are skipped (logged as skipped_excluded).', fields: [
		{ path: 'senders', label: 'Sender contains', type: 'list' }, { path: 'domains', label: 'Sender domains', type: 'list' },
		{ path: 'subjects', label: 'Subject patterns (regular expressions)', type: 'list' }, { path: 'bodyPatterns', label: 'Body contains', type: 'list' },
	] },
	alerts: { title: 'Alerts', help: 'Critical issues alert the department recipients and the admin list. Email goes through your SMTP relay (the mailboxes stay read-only); Teams through incoming webhooks.', fields: [
		{ path: 'emailEnabled', label: 'Send email alerts', type: 'bool' }, { path: 'teamsEnabled', label: 'Send Teams alerts', type: 'bool' },
		{ path: 'levels', label: 'Levels that alert', type: 'multi', options: ['Critical', 'High', 'Medium', 'Low'] },
		{ path: 'adminEmails', label: 'Admin alert list', type: 'list' }, { path: 'globalTeamsWebhook', label: 'Teams webhook for all alerts', type: 'secret' },
		{ path: 'quietHours.enabled', label: 'Quiet hours', type: 'bool' }, { path: 'quietHours.start', label: 'Quiet from (HH:MM)', type: 'text' }, { path: 'quietHours.end', label: 'Quiet until (HH:MM)', type: 'text' },
		{ path: 'criticalIgnoresQuietHours', label: 'Critical alerts ignore quiet hours', type: 'bool' },
		{ path: 'highUnownedHours', label: 'Tell the department head when a High issue has no owner after (hours, 0 = off)', type: 'number' },
		{ path: 'smtp.host', label: 'SMTP host', type: 'text' }, { path: 'smtp.port', label: 'SMTP port', type: 'number' }, { path: 'smtp.secure', label: 'TLS from the start (port 465)', type: 'bool' },
		{ path: 'smtp.user', label: 'SMTP user', type: 'text' }, { path: 'smtp.pass', label: 'SMTP password', type: 'secret' }, { path: 'smtp.from', label: 'From address', type: 'text' },
	] },
	working: { title: 'Working well', fields: [{ path: 'enabledTypes', label: 'Signal types shown', type: 'multi', options: ['positive_feedback', 'sla_met', 'resolved_confirmed', 'clean_handling'] }, { path: 'threshold', label: 'Confidence threshold', type: 'number', step: 0.05 }] },
	grounding: { title: 'Grounding and verification', fields: [
		{ path: 'criticEnabled', label: 'Independent verification (critic) pass', type: 'bool' }, { path: 'autoApproveFromEmail', label: 'Add customers, equipment and people named in email to the knowledge base automatically', type: 'bool' }, { path: 'reviewUnverifiedEntities', label: 'When that is off: send issues with an unverified entity to Needs review', type: 'bool' },
		{ path: 'evidenceMatchMin', label: 'Evidence match needed (1 = exact)', type: 'number', step: 0.05 },
		{ path: 'metricThresholds', label: 'Hallucination metric alert thresholds', type: 'json' },
	] },
	microsoft: { title: 'Microsoft 365 (read-only)', help: 'App registration with the Mail.Read application permission, limited to the mailboxes by an application access policy (docs/m365-setup.md).', fields: [{ path: 'tenantId', label: 'Tenant ID', type: 'text' }, { path: 'clientId', label: 'Client ID', type: 'text' }, { path: 'clientSecret', label: 'Client secret', type: 'secret' }] },
	sso: { title: 'Sign-in', help: 'Microsoft Entra ID single sign-on. Redirect URI to register: <APP_URL>/api/auth/sso/callback. Leave tenant, client and secret empty to reuse the Microsoft 365 app registration.', fields: [
		{ path: 'enabled', label: 'Sign in with Microsoft', type: 'bool' }, { path: 'tenantId', label: 'Tenant ID', type: 'text' }, { path: 'clientId', label: 'Client ID', type: 'text' }, { path: 'clientSecret', label: 'Client secret', type: 'secret' },
		{ path: 'allowLocalLogin', label: 'Also allow local passwords', type: 'bool' },
	] },
	retention: { title: 'Retention', fields: [
		{ path: 'threadCacheHours', label: 'Email text kept for thread context (hours, max 48 recommended)', type: 'number' }, { path: 'auditDays', label: 'Audit log (days)', type: 'number' },
		{ path: 'runDays', label: 'Run log (days)', type: 'number' }, { path: 'emailLogDays', label: 'Email processing log (days)', type: 'number' }, { path: 'errorDays', label: 'Error log (days)', type: 'number' }, { path: 'verificationDays', label: 'Verification results (days)', type: 'number' },
	] },
	permissions: { title: 'Export permission', fields: [{ path: 'exportRoles', label: 'Roles that can export', type: 'multi', options: ['admin', 'management', 'dept_head', 'viewer'] }] },
};
// Three pages instead of seventeen, each with a few labelled sub-sections; small panels sit side by side.
const WIDE = new Set(['mailboxes', 'departments', 'categories', 'ai', 'alerts', 'criticality']);
const PAGES: { key: string; label: string; subs: { heading: string; items: string[] }[] }[] = [
	{ key: 'connection', label: 'Connection', subs: [
		{ heading: 'Mailboxes', items: ['mailboxes'] },
		{ heading: 'Microsoft 365 and sign-in', items: ['microsoft', 'sso'] },
	] },
	{ key: 'system', label: 'System', subs: [
		{ heading: 'Analysis and schedule', items: ['analysis', 'general'] },
		{ heading: 'AI model', items: ['ai'] },
		{ heading: 'Performance matrix and equipment', items: ['matrix', 'vehicles'] },
		{ heading: 'Alerts', items: ['alerts'] },
		{ heading: 'Grounding and working well', items: ['grounding', 'working'] },
		{ heading: 'Data retention and export', items: ['retention', 'permissions'] },
	] },
	{ key: 'rules', label: 'Business rules', subs: [
		{ heading: 'Departments and routing', items: ['departments'] },
		{ heading: 'Categories', items: ['categories'] },
		{ heading: 'Criticality and exclusions', items: ['criticality', 'exclusions'] },
	] },
];

export default function Settings() {
	const [page, setPage] = useState('connection');
	const s = useQuery({ queryKey: ['settings'], queryFn: () => api('/api/admin/settings') });
	const cur = PAGES.find((p) => p.key === page)!;
	const render = (k: string) => k === 'mailboxes' ? <Mailboxes /> : k === 'departments' ? <Departments /> : k === 'categories' ? <Categories /> : <GroupForm group={k} value={s.data?.[k]} />;
	return (
		<div className="page">
			<Title small kw="Settings" rest="" sub="Every change is written to the audit log." />
			<Tabs value={page} onChange={setPage} tabs={PAGES.map((p) => ({ key: p.key, label: p.label }))} />
			{s.isLoading ? <Loading /> : s.error ? <ErrorBox error={s.error} /> : (
				<div className="set-page">{cur.subs.map((sub) => (
					<section key={sub.heading} className="set-sub">
						<h3 className="set-sub-h">{sub.heading}</h3>
						<div className="set-grid">{sub.items.map((k) => <div key={k} className={WIDE.has(k) ? 'span2' : ''}>{render(k)}</div>)}</div>
					</section>
				))}</div>
			)}
		</div>
	);
}

function GroupForm({ group, value }: { group: string; value: any }) {
	const qc = useQueryClient();
	const G = GROUPS[group];
	const [v, setV] = useState<any>(value);
	const [jsonErr, setJsonErr] = useState('');
	useEffect(() => setV(value), [value]);
	const save = useMutation({ mutationFn: () => api(`/api/admin/settings/${group}`, { method: 'PATCH', body: v }), onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }) });
	return (
		<Card title={G.title} tone="blue">
			{G.help && <p className="muted small" style={{ marginTop: 0 }}>{G.help}</p>}
			<fieldset>
				{G.fields.map((f) => {
					const cur = get(v, f.path);
					const setF = (x: any) => setV(setPath(v, f.path, x));
					if (f.type === 'bool') return <label key={f.path} className="inline" style={{ display: 'flex', marginTop: 10 }}><input type="checkbox" checked={!!cur} onChange={(e) => setF(e.target.checked)} /> {f.label}</label>;
					if (f.type === 'multi') return <div key={f.path} style={{ marginTop: 10 }}><span className="muted small">{f.label}</span><div className="row" style={{ marginTop: 4 }}>{f.options!.map((o) => <label key={o} className="inline"><input type="checkbox" checked={(cur || []).includes(o)} onChange={(e) => setF(e.target.checked ? [...(cur || []), o] : (cur || []).filter((x: string) => x !== o))} /> {o.replace(/_/g, ' ')}</label>)}</div></div>;
					if (f.type === 'secret') { const isSet = get(v, f.path.replace(/(\w+)$/, (m) => `${m}Set`)) || get(v, `${f.path}KeySet`) || get(v, f.path.replace(/Key$/, 'KeySet')); return <label key={f.path} className="f">{f.label} {isSet && <span className="ok">(saved)</span>}<input type="password" autoComplete="new-password" placeholder={isSet ? 'Leave empty to keep' : ''} value={cur || ''} onChange={(e) => setF(e.target.value)} /></label>; }
					if (f.type === 'list') return <label key={f.path} className="f">{f.label}{f.help && <span> · {f.help}</span>}<textarea rows={Math.max(2, (cur || []).length + 1)} value={(cur || []).join('\n')} onChange={(e) => setF(e.target.value.split('\n').map((x) => x.trim()).filter(Boolean))} /></label>;
					if (f.type === 'json') return <label key={f.path} className="f">{f.label}<textarea className="code" style={{ minHeight: 160 }} defaultValue={JSON.stringify(cur, null, 2)} onBlur={(e) => { try { setF(JSON.parse(e.target.value)); setJsonErr(''); } catch { setJsonErr(`${f.label}: not valid JSON`); } }} /></label>;
					if (f.type === 'select') return <label key={f.path} className="f">{f.label}<select value={String(cur)} onChange={(e) => setF(f.path === 'windowDays' ? Number(e.target.value) : e.target.value)}>{f.options!.map((o) => <option key={o}>{o}</option>)}</select></label>;
					return <label key={f.path} className="f">{f.label}{f.help && <span> · {f.help}</span>}<input type={f.type === 'number' ? 'number' : 'text'} step={f.step || 'any'} value={cur ?? ''} onChange={(e) => setF(f.type === 'number' ? Number(e.target.value) : e.target.value)} /></label>;
				})}
			</fieldset>
			{jsonErr && <div className="error">{jsonErr}</div>}
			<div className="row"><button className="btn primary" disabled={!!jsonErr || save.isPending} onClick={() => save.mutate()}>Save</button>{save.isSuccess && <span className="ok">Saved</span>}</div>
			<ErrorBox error={save.error} />
		</Card>
	);
}

function Mailboxes() {
	const qc = useQueryClient();
	const L = useLookups().data;
	const q = useQuery({ queryKey: ['mailboxes'], queryFn: () => api('/api/admin/mailboxes') });
	const [addr, setAddr] = useState('');
	const [tests, setTests] = useState<Record<number, any>>({});
	const r = () => { qc.invalidateQueries({ queryKey: ['mailboxes'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); };
	const add = useMutation({ mutationFn: () => api('/api/admin/mailboxes', { body: { address: addr } }), onSuccess: () => { setAddr(''); r(); } });
	const patch = useMutation({ mutationFn: (x: any) => api(`/api/admin/mailboxes/${x.id}`, { method: 'PATCH', body: x.b }), onSuccess: r });
	return (
		<Card title="Mailboxes" tone="blue">
			<p className="muted small" style={{ marginTop: 0 }}>The default department applies to every issue from that mailbox (a routing rule: rules win over the model).</p>
			{q.isLoading ? <Loading /> : <table className="tbl"><thead><tr><th>Mailbox</th><th>Enabled</th><th>Paused</th><th>Default department</th><th>Last success</th><th /></tr></thead>
				<tbody>{q.data.map((m: any) => (
					<tr key={m.id} className={m.enabled ? '' : 'dim'}><td><b>{m.address}</b>{m.last_error && <div className="small status-open">{m.last_error}</div>}{tests[m.id] && <div className={`small ${tests[m.id].ok ? 'ok' : 'status-open'}`}>{tests[m.id].ok ? `Readable: ${tests[m.id].inbox} items in Inbox` : tests[m.id].reason}</div>}</td>
						<td><input type="checkbox" checked={m.enabled} onChange={(e) => patch.mutate({ id: m.id, b: { enabled: e.target.checked } })} /></td>
						<td><input type="checkbox" checked={m.paused} onChange={(e) => patch.mutate({ id: m.id, b: { paused: e.target.checked } })} /></td>
						<td><select value={m.default_department_id || ''} onChange={(e) => patch.mutate({ id: m.id, b: { default_department_id: e.target.value ? Number(e.target.value) : null } })}><option value="">None (model decides)</option>{(L?.allDepartments || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></td>
						<td>{ago(m.last_success_at)}</td><td><button className="btn small" onClick={async () => setTests({ ...tests, [m.id]: await api(`/api/admin/mailboxes/${m.id}/test`, { body: {} }) })}>Test connection</button></td></tr>))}</tbody></table>}
			<div className="row"><input placeholder="mailbox@company.com" value={addr} onChange={(e) => setAddr(e.target.value)} style={{ width: 300 }} /><button className="btn" onClick={() => add.mutate()}>Add mailbox</button></div>
			<ErrorBox error={add.error || patch.error} />
		</Card>
	);
}

function Departments() {
	const qc = useQueryClient();
	const depts = useQuery({ queryKey: ['admin-depts'], queryFn: () => api('/api/admin/departments') });
	const rules = useQuery({ queryKey: ['routing'], queryFn: () => api('/api/admin/routing') });
	const users = useQuery({ queryKey: ['users'], queryFn: () => api('/api/admin/users') });
	const [d, setD] = useState<any>(null);
	const [rule, setRule] = useState<any>({ kind: 'keyword', pattern: '', department_id: '', priority: 10 });
	const r = () => { qc.invalidateQueries({ queryKey: ['admin-depts'] }); qc.invalidateQueries({ queryKey: ['routing'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); };
	const saveD = useMutation({ mutationFn: () => api('/api/admin/departments', { body: d }), onSuccess: () => { setD(null); r(); } });
	const saveR = useMutation({ mutationFn: () => api('/api/admin/routing', { body: { ...rule, department_id: Number(rule.department_id) } }), onSuccess: () => { setRule({ kind: 'keyword', pattern: '', department_id: '', priority: 10 }); r(); } });
	const delR = useMutation({ mutationFn: (id: number) => api(`/api/admin/routing/${id}`, { method: 'DELETE' }), onSuccess: r });
	return (
		<>
			<Card title="Departments" tone="blue" right={<button className="btn small" onClick={() => setD({ name: '', alert_emails: [], head_user_id: null, teams_webhook: '' })}>Add department</button>}>
				{d && <div className="card" style={{ marginBottom: 12 }}>
					<div className="grid2"><label className="f">Name<input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
						<label className="f">Head<select value={d.head_user_id || ''} onChange={(e) => setD({ ...d, head_user_id: e.target.value ? Number(e.target.value) : null })}><option value="">None</option>{(users.data || []).map((u: any) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}</select></label></div>
					<label className="f">Alert recipients (one email per line)<textarea rows={3} value={(d.alert_emails || []).join('\n')} onChange={(e) => setD({ ...d, alert_emails: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></label>
					<label className="f">Teams webhook for this department {d.teams_webhook_set && <span className="ok">(saved)</span>}<input type="password" placeholder={d.teams_webhook_set ? 'Leave empty to keep' : 'https://…'} value={d.teams_webhook || ''} onChange={(e) => setD({ ...d, teams_webhook: e.target.value })} /></label>
					<div className="row"><label className="inline"><input type="checkbox" checked={d.active !== false} onChange={(e) => setD({ ...d, active: e.target.checked })} /> Active</label><button className="btn primary" onClick={() => saveD.mutate()}>Save</button><button className="btn" onClick={() => setD(null)}>Cancel</button></div>
					<ErrorBox error={saveD.error} />
				</div>}
				{depts.isLoading ? <Loading /> : <table className="tbl"><thead><tr><th>Department</th><th>Head</th><th>Alert recipients</th><th>Teams</th><th /></tr></thead>
					<tbody>{depts.data.map((x: any) => <tr key={x.id} className={x.active ? '' : 'dim'}><td><b>{x.name}</b></td><td>{x.head_email || '—'}</td><td className="small">{x.alert_emails.join(', ') || '—'}</td><td>{x.teams_webhook_set ? 'yes' : '—'}</td><td><button className="btn small" onClick={() => setD({ ...x, teams_webhook: '' })}>Edit</button></td></tr>)}</tbody></table>}
			</Card>
			<div style={{ height: 18 }} />
			<Card title="Routing rules" tone="purple">
				<p className="muted small" style={{ marginTop: 0 }}>The first matching rule (lowest priority number) sets the department and wins over the model. Then the mailbox default, then the category default, then the model; otherwise Unassigned.</p>
				{rules.isLoading ? <Loading /> : <table className="tbl"><thead><tr><th>Priority</th><th>Kind</th><th>Pattern</th><th>Department</th><th>Note</th><th /></tr></thead>
					<tbody>{rules.data.map((x: any) => <tr key={x.id}><td>{x.priority}</td><td>{x.kind.replace('_', ' ')}</td><td><code>{x.pattern}</code></td><td>{x.department}</td><td className="small">{x.note}</td><td><button className="btn small danger" onClick={() => delR.mutate(x.id)}>Delete</button></td></tr>)}</tbody></table>}
				<div className="row">
					<input type="number" style={{ width: 80 }} value={rule.priority} onChange={(e) => setRule({ ...rule, priority: Number(e.target.value) })} title="Priority" />
					<select value={rule.kind} onChange={(e) => setRule({ ...rule, kind: e.target.value })}><option value="keyword">Keyword in subject or body</option><option value="sender_domain">Sender domain</option><option value="mailbox">Mailbox</option><option value="category">Category</option></select>
					<input placeholder="Pattern" value={rule.pattern} onChange={(e) => setRule({ ...rule, pattern: e.target.value })} />
					<select value={rule.department_id} onChange={(e) => setRule({ ...rule, department_id: e.target.value })}><option value="">Department…</option>{(depts.data || []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
					<button className="btn" onClick={() => saveR.mutate()}>Add rule</button>
				</div>
				<ErrorBox error={saveR.error} />
			</Card>
		</>
	);
}

function Categories() {
	const qc = useQueryClient();
	const cats = useQuery({ queryKey: ['admin-cats'], queryFn: () => api('/api/admin/categories') });
	const L = useLookups().data;
	const [c, setC] = useState<any>(null);
	const save = useMutation({ mutationFn: () => api('/api/admin/categories', { body: c }), onSuccess: () => { setC(null); qc.invalidateQueries({ queryKey: ['admin-cats'] }); qc.invalidateQueries({ queryKey: ['lookups'] }); } });
	const tops = (cats.data || []).filter((x: any) => !x.parent_id);
	return (
		<Card title="Categories" tone="blue" right={<button className="btn small" onClick={() => setC({ name: '', parent_id: null, default_department_id: null, description: '' })}>Add category</button>}>
			{c && <div className="card" style={{ marginBottom: 12 }}>
				<div className="grid3"><label className="f">Name<input value={c.name} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
					<label className="f">Sub-category of<select value={c.parent_id || ''} onChange={(e) => setC({ ...c, parent_id: e.target.value ? Number(e.target.value) : null })}><option value="">(top level)</option>{tops.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
					<label className="f">Default department<select value={c.default_department_id || ''} onChange={(e) => setC({ ...c, default_department_id: e.target.value ? Number(e.target.value) : null })}><option value="">None (model decides)</option>{(L?.allDepartments || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label></div>
				<label className="f">Description (written into the prompt)<input value={c.description} onChange={(e) => setC({ ...c, description: e.target.value })} /></label>
				<div className="row"><label className="inline"><input type="checkbox" checked={c.active !== false} onChange={(e) => setC({ ...c, active: e.target.checked })} /> Active</label><button className="btn primary" onClick={() => save.mutate()}>Save</button><button className="btn" onClick={() => setC(null)}>Cancel</button></div>
				<ErrorBox error={save.error} />
			</div>}
			{cats.isLoading ? <Loading /> : <table className="tbl"><thead><tr><th>Category</th><th>Description</th><th>Default department</th><th /></tr></thead>
				<tbody>{(cats.data || []).map((x: any) => <tr key={x.id} className={x.active ? '' : 'dim'}><td style={{ paddingLeft: x.parent_id ? 28 : 8 }}>{x.parent_id ? '↳ ' : ''}<b>{x.name}</b></td><td className="small">{x.description}</td>
					<td>{(L?.allDepartments || []).find((d: any) => d.id === x.default_department_id)?.name || '—'}</td><td><button className="btn small" onClick={() => setC(x)}>Edit</button></td></tr>)}</tbody></table>}
		</Card>
	);
}

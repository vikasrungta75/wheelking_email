/** Admin: operations, settings, departments, categories, routing, mailboxes, users, logs. */
import { q, one } from '../db';
import { getSettings, saveSettings, publicSettings, seal, type AllSettings } from '../settings';
import { audit } from '../audit';
import { hashPassword } from '../auth';
import { runAnalysis, reanalyseEmail, runState } from '../pipeline/run';
import { graphConfigured, graphHealth, testMailbox } from '../mail/graph';
import { mailSource, sourceReady } from '../mail/index';
import { aiStatus, clearAiPause, listModels } from '../ai/llm';
import { startImport, importStatus, stopImport } from '../importer';
import { listImportFiles, previewFile, importDir } from '../mail/csvImport';
import { resetTaxonomy } from '../kb/taxonomy';
import { currentWindow, addDays } from '../time';
import { matrix, matrixEntity, type Tab, type Lens } from '../matrix';
import { route, json, page, csv, csvResponse, HttpError } from './router';

// ── Performance Matrix ─────────────────────────────────────────────────────
route('GET', '/api/matrix', { summary: 'Performance Matrix: one tab and lens, monthly over max 12 months', tag: 'Performance matrix', query: ['tab', 'lens', 'from', 'to'] }, async (c) => {
	const tab = (['offenders', 'customers', 'vehicles', 'categories'].includes(c.url.searchParams.get('tab') || '') ? c.url.searchParams.get('tab') : 'offenders') as Tab;
	const lens = (['repeat', 'working', 'gaps'].includes(c.url.searchParams.get('lens') || '') ? c.url.searchParams.get('lens') : 'repeat') as Lens;
	return matrix(c.user, tab, lens, c.url.searchParams.get('from'), c.url.searchParams.get('to'));
});
route('GET', '/api/matrix/:tab/:id', { summary: 'One entity: monthly chart data and its issues', tag: 'Performance matrix', query: ['from', 'to'] }, async (c) => matrixEntity(c.user, c.params.tab as Tab, Number(c.params.id), c.url.searchParams.get('from'), c.url.searchParams.get('to')));

// ── Operations ──────────────────────────────────────────────────────────────
route('POST', '/api/admin/run', { summary: 'Run analysis now (all mailboxes or one)', tag: 'Operations', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!(await sourceReady())) throw new HttpError(400, 'Microsoft 365 is not connected (Settings → Microsoft 365)');
	await audit(c.user.email, 'run.manual', { after: b, ip: c.ip });
	return runAnalysis({ kind: 'manual', by: c.user.email, source: mailSource(), mailboxIds: b.mailboxId ? [Number(b.mailboxId)] : undefined });
});
route('POST', '/api/admin/backfill', { summary: 'Backfill a date range (issues go to Historical only)', tag: 'Operations', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!/^\d{4}-\d\d-\d\d$/.test(b.from) || !/^\d{4}-\d\d-\d\d$/.test(b.to) || b.from > b.to) throw new HttpError(400, 'Give a valid from and to date');
	const s = await getSettings();
	const w = currentWindow(s.general.timezone, s.analysis.windowDays);
	if (b.from >= w.firstDay) throw new HttpError(400, `Backfill must end before the current window (${w.firstDay}); those days are analysed normally`);
	await audit(c.user.email, 'run.backfill', { after: b, ip: c.ip });
	return runAnalysis({ kind: 'backfill', by: c.user.email, source: mailSource(), mailboxIds: b.mailboxId ? [Number(b.mailboxId)] : undefined, backfill: { from: b.from, to: b.to < w.firstDay ? b.to : addDays(w.firstDay, -1) } });
});
// ── Import historical email from CSV ──────────────────────────────────────────
route('GET', '/api/admin/import/files', { summary: 'List CSV files found in the import folder', tag: 'Operations', access: 'admin' }, async () => ({ dir: importDir(), files: listImportFiles(), job: importStatus() }));
route('GET', '/api/admin/import/preview/:file', { summary: 'Preview one import file (columns, row count, date range)', tag: 'Operations', access: 'admin' }, async (c) => previewFile(c.params.file));
route('GET', '/api/admin/import/status', { summary: 'Progress of the running import', tag: 'Operations', access: 'admin' }, async () => importStatus() || { running: false });
route('POST', '/api/admin/import/stop', { summary: 'Stop the running import (resumable)', tag: 'Operations', access: 'admin' }, async (c) => { stopImport(); await audit(c.user.email, 'import.stop', { ip: c.ip }); return { ok: true }; });
route('POST', '/api/admin/import', { summary: 'Import historical email from CSV into Historical', tag: 'Operations', access: 'admin' }, async (c) => {
	const b = await c.body();
	const files = (Array.isArray(b.files) ? b.files : []).map((f: string) => String(f)).filter(Boolean);
	if (!files.length) throw new HttpError(400, 'Choose at least one file from the import folder');
	const provider = b.provider === 'offline' ? 'offline' : 'configured';
	await audit(c.user.email, 'import.start', { after: { files, provider, from: b.from, to: b.to }, ip: c.ip });
	const r = await startImport({ files, from: b.from || undefined, to: b.to || undefined, provider, by: c.user.email });
	if (!r.ok) throw new HttpError(400, r.error);
	return r;
});
route('POST', '/api/admin/emails/:id/reanalyse', { summary: 'Re-analyse one email', tag: 'Operations', access: 'admin' }, async (c) => {
	const out = await reanalyseEmail(Number(c.params.id), c.user.email, mailSource());
	return { created: out.created, updated: out.updated, working: out.working, review: out.review, rejected: out.rejected };
});
route('GET', '/api/admin/health', { summary: 'Microsoft 365 connection, AI status, mailboxes, LLM usage and cost', tag: 'Operations', access: 'admin' }, async () => {
	const usage = await q<any>(`select to_char(at, 'YYYY-MM-DD') as day, coalesce(m.address, '(none)') mailbox, u.model, count(*)::int calls, sum(tokens_in)::int tokens_in, sum(tokens_out)::int tokens_out, round(sum(cost)::numeric, 4)::float cost
		from llm_usage u left join mailboxes m on m.id=u.mailbox_id where at > now() - interval '30 days' group by 1,2,3 order by 1 desc, 2`);
	const mailboxes = await q<any>(`select m.*, (select count(*)::int from email_mailbox_links l where l.mailbox_id=m.id) emails from mailboxes m order by id`);
	return { source: mailSource().name, graph: { configured: await graphConfigured(), ...graphHealth }, ai: await aiStatus(), running: [...runState.active], lastRunAt: runState.lastRunAt, mailboxes, usage };
});
route('POST', '/api/admin/ai/clear-pause', { summary: 'Resume the AI after a pause', tag: 'Operations', access: 'admin' }, async (c) => { clearAiPause(); await audit(c.user.email, 'ai.resume', { ip: c.ip }); return { ok: true }; });
route('POST', '/api/admin/ai/models', { summary: 'List the models a provider offers', tag: 'Settings', access: 'admin' }, async (c) => { const b = await c.body(); return { models: await listModels(b.provider, b.key) }; });

// ── Mailboxes ───────────────────────────────────────────────────────────────
route('GET', '/api/admin/mailboxes', { summary: 'Mailboxes', tag: 'Settings', access: 'admin' }, async () => q<any>('select m.*, d.name department from mailboxes m left join departments d on d.id=m.default_department_id order by m.id'));
route('POST', '/api/admin/mailboxes', { summary: 'Add a mailbox', tag: 'Settings', access: 'admin' }, async (c) => {
	const b = await c.body();
	const a = String(b.address || '').trim().toLowerCase();
	if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a)) throw new HttpError(400, 'Enter a mailbox address');
	const r = await one('insert into mailboxes (address, display_name, default_department_id) values ($1,$2,$3) on conflict (address) do update set enabled=true returning *', [a, b.display_name || '', b.default_department_id || null]);
	await audit(c.user.email, 'mailbox.add', { entity: 'mailbox', entityId: a, after: r, ip: c.ip });
	return r;
});
route('PATCH', '/api/admin/mailboxes/:id', { summary: 'Edit, enable/disable, pause/resume a mailbox', tag: 'Settings', access: 'admin' }, async (c) => {
	const b = await c.body();
	const before = await one('select * from mailboxes where id=$1', [c.params.id]);
	if (!before) throw new HttpError(404, 'Not found');
	const after = await one(`update mailboxes set enabled=coalesce($2,enabled), paused=coalesce($3,paused), display_name=coalesce($4,display_name), folders=coalesce($5,folders),
		default_department_id=case when $6::boolean then $7::int else default_department_id end where id=$1 returning *`,
		[c.params.id, b.enabled ?? null, b.paused ?? null, b.display_name ?? null, b.folders ?? null, 'default_department_id' in b, b.default_department_id || null]);
	await audit(c.user.email, 'mailbox.edit', { entity: 'mailbox', entityId: c.params.id, before, after, ip: c.ip });
	return after;
});
route('DELETE', '/api/admin/mailboxes/:id', { summary: 'Remove a mailbox (its history is kept)', tag: 'Settings', access: 'admin' }, async (c) => {
	const before = await one('select * from mailboxes where id=$1', [c.params.id]);
	await q('update mailboxes set enabled=false where id=$1', [c.params.id]);
	await audit(c.user.email, 'mailbox.remove', { entity: 'mailbox', entityId: c.params.id, before, ip: c.ip });
	return { ok: true };
});
route('POST', '/api/admin/mailboxes/:id/test', { summary: 'Test the connection to a mailbox', tag: 'Settings', access: 'admin' }, async (c) => {
	const m = await one<any>('select address from mailboxes where id=$1', [c.params.id]);
	return testMailbox(m.address);
});

// ── Settings ────────────────────────────────────────────────────────────────
route('GET', '/api/admin/settings', { summary: 'All settings (secrets shown only as set / not set)', tag: 'Settings', access: 'admin' }, async () => publicSettings(await getSettings(true)));
const SECRET_FIELDS: Record<string, [string, string][]> = {
	ai: [['anthropicKey', 'anthropicKeyEnc'], ['geminiKey', 'geminiKeyEnc']],
	microsoft: [['clientSecret', 'clientSecretEnc']],
	sso: [['clientSecret', 'clientSecretEnc']],
	alerts: [['globalTeamsWebhook', 'globalTeamsWebhookEnc']],
};
route('PATCH', '/api/admin/settings/:group', { summary: 'Change a settings group', tag: 'Settings', access: 'admin' }, async (c) => {
	const g = c.params.group as keyof AllSettings;
	const cur = await getSettings(true);
	if (!(g in cur)) throw new HttpError(400, 'Unknown settings group');
	const b = await c.body();
	for (const [plain, enc] of SECRET_FIELDS[g] || []) {
		if (typeof b[plain] === 'string') { if (b[plain]) b[enc] = seal(b[plain].trim()); delete b[plain]; }
	}
	if (g === 'alerts' && b.smtp && typeof b.smtp.pass === 'string') { if (b.smtp.pass) b.smtp.passEnc = seal(b.smtp.pass); delete b.smtp.pass; }
	for (const k of Object.keys(b)) if (k.endsWith('Set')) delete b[k];
	if (b.smtp) for (const k of Object.keys(b.smtp)) if (k.endsWith('Set')) delete b.smtp[k];
	if (g === 'analysis') {
		if (b.windowDays !== undefined) b.windowDays = Math.max(1, Math.min(2, Math.round(Number(b.windowDays))));
		if (b.intervalMinutes !== undefined) b.intervalMinutes = Math.max(1, Math.min(240, Number(b.intervalMinutes)));
		if (b.confidenceThreshold !== undefined) b.confidenceThreshold = Math.max(0, Math.min(1, Number(b.confidenceThreshold)));
	}
	if (g === 'general' && b.timezone) { try { new Intl.DateTimeFormat('en', { timeZone: b.timezone }); } catch { throw new HttpError(400, 'Unknown time zone'); } }
	if (g === 'vehicles' && Array.isArray(b.patterns)) for (const p of b.patterns) { try { new RegExp(p); } catch { throw new HttpError(400, `Invalid pattern: ${p}`); } }
	if (g === 'ai') clearAiPause();
	const { before, after } = await saveSettings(g, b, c.user.email);
	const mask = (o: any) => JSON.parse(JSON.stringify(o, (k, v) => (k.endsWith('Enc') ? (v ? '(set)' : '') : v)));
	await audit(c.user.email, 'settings.change', { entity: 'settings', entityId: g, before: mask(before), after: mask(after), ip: c.ip });
	return publicSettings(await getSettings(true));
});

// ── Departments, categories, routing ───────────────────────────────────────
route('GET', '/api/admin/departments', { summary: 'Departments with heads and alert recipients', tag: 'Settings', access: 'admin' }, async () =>
	q<any>(`select d.id, d.name, d.head_user_id, d.alert_emails, d.teams_webhook_enc <> '' teams_webhook_set, d.active, d.sort, u.email head_email from departments d left join users u on u.id=d.head_user_id order by d.sort, d.name`));
route('POST', '/api/admin/departments', { summary: 'Add or edit a department', tag: 'Settings', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!String(b.name || '').trim()) throw new HttpError(400, 'Name required');
	const hook = typeof b.teams_webhook === 'string' && b.teams_webhook ? seal(b.teams_webhook) : null;
	const before = b.id ? await one('select * from departments where id=$1', [b.id]) : null;
	const r = b.id
		? await one(`update departments set name=$2, head_user_id=$3, alert_emails=$4, active=coalesce($5,active), sort=coalesce($6,sort), teams_webhook_enc=coalesce($7,teams_webhook_enc) where id=$1 returning id, name`, [b.id, b.name.trim(), b.head_user_id || null, b.alert_emails || [], b.active ?? null, b.sort ?? null, hook])
		: await one(`insert into departments (name, head_user_id, alert_emails, sort, teams_webhook_enc) values ($1,$2,$3,$4,coalesce($5,'')) returning id, name`, [b.name.trim(), b.head_user_id || null, b.alert_emails || [], b.sort ?? 100, hook]);
	resetTaxonomy();
	await audit(c.user.email, b.id ? 'department.edit' : 'department.add', { entity: 'department', entityId: (r as any).id, before, after: { ...b, teams_webhook: b.teams_webhook ? '(set)' : undefined }, ip: c.ip });
	return r;
});
route('GET', '/api/admin/categories', { summary: 'Category taxonomy', tag: 'Settings', access: 'admin' }, async () => q<any>('select * from categories order by coalesce(parent_id, id), parent_id nulls first, sort, name'));
route('POST', '/api/admin/categories', { summary: 'Add or edit a category or sub-category', tag: 'Settings', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!String(b.name || '').trim()) throw new HttpError(400, 'Name required');
	const before = b.id ? await one('select * from categories where id=$1', [b.id]) : null;
	const r = b.id
		? await one('update categories set name=$2, parent_id=$3, default_department_id=$4, description=$5, active=coalesce($6,active), sort=coalesce($7,sort) where id=$1 returning *', [b.id, b.name.trim(), b.parent_id || null, b.default_department_id || null, b.description || '', b.active ?? null, b.sort ?? null])
		: await one('insert into categories (name, parent_id, default_department_id, description, sort) values ($1,$2,$3,$4,$5) returning *', [b.name.trim(), b.parent_id || null, b.default_department_id || null, b.description || '', b.sort ?? 100]);
	resetTaxonomy();
	await audit(c.user.email, b.id ? 'category.edit' : 'category.add', { entity: 'category', entityId: (r as any).id, before, after: r, ip: c.ip });
	return r;
});
route('GET', '/api/admin/routing', { summary: 'Routing rules (rules win over the model)', tag: 'Settings', access: 'admin' }, async () => q<any>('select r.*, d.name department from routing_rules r join departments d on d.id=r.department_id order by r.priority, r.id'));
route('POST', '/api/admin/routing', { summary: 'Add or edit a routing rule', tag: 'Settings', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!['keyword', 'sender_domain', 'mailbox', 'category'].includes(b.kind) || !String(b.pattern || '').trim() || !b.department_id) throw new HttpError(400, 'Kind, pattern and department are required');
	const before = b.id ? await one('select * from routing_rules where id=$1', [b.id]) : null;
	const r = b.id
		? await one('update routing_rules set kind=$2, pattern=$3, department_id=$4, priority=$5, active=coalesce($6,active), note=$7 where id=$1 returning *', [b.id, b.kind, b.pattern.trim(), b.department_id, b.priority ?? 100, b.active ?? null, b.note || ''])
		: await one('insert into routing_rules (kind, pattern, department_id, priority, note) values ($1,$2,$3,$4,$5) returning *', [b.kind, b.pattern.trim(), b.department_id, b.priority ?? 100, b.note || '']);
	await audit(c.user.email, b.id ? 'routing.edit' : 'routing.add', { entity: 'routing_rule', entityId: (r as any).id, before, after: r, ip: c.ip });
	return r;
});
route('DELETE', '/api/admin/routing/:id', { summary: 'Delete a routing rule', tag: 'Settings', access: 'admin' }, async (c) => {
	const before = await one('select * from routing_rules where id=$1', [c.params.id]);
	await q('delete from routing_rules where id=$1', [c.params.id]);
	await audit(c.user.email, 'routing.delete', { entity: 'routing_rule', entityId: c.params.id, before, ip: c.ip });
	return { ok: true };
});

// ── Users ───────────────────────────────────────────────────────────────────
route('GET', '/api/admin/users', { summary: 'Users, roles and departments', tag: 'Users', access: 'admin' }, async () =>
	q<any>(`select u.id, u.email, u.name, u.role, u.active, u.last_login_at, u.password_hash is not null has_password, u.sso_subject is not null sso_linked,
		coalesce(array_agg(ud.department_id) filter (where ud.department_id is not null), '{}') departments from users u left join user_departments ud on ud.user_id=u.id group by u.id order by u.email`));
route('POST', '/api/admin/users', { summary: 'Add or edit a user', tag: 'Users', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!['admin', 'management', 'dept_head', 'viewer'].includes(b.role)) throw new HttpError(400, 'Choose a role');
	const email = String(b.email || '').trim().toLowerCase();
	if (!b.id && !/^[^@\s]+@[^@\s]+$/.test(email)) throw new HttpError(400, 'Enter an email');
	if (['dept_head', 'viewer'].includes(b.role) && !(b.departments || []).length) throw new HttpError(400, 'Choose at least one department for this role');
	if (b.id === c.user.id && (b.role !== 'admin' || b.active === false)) throw new HttpError(400, 'You cannot remove your own admin access');
	const before = b.id ? await one('select id, email, name, role, active from users where id=$1', [b.id]) : null;
	const hash = b.password ? await hashPassword(b.password) : null;
	const u = b.id
		? await one<any>('update users set name=$2, role=$3, active=coalesce($4,active), password_hash=coalesce($5,password_hash) where id=$1 returning id, email', [b.id, b.name || '', b.role, b.active ?? null, hash])
		: await one<any>('insert into users (email, name, role, password_hash) values ($1,$2,$3,$4) returning id, email', [email, b.name || '', b.role, hash]);
	await q('delete from user_departments where user_id=$1', [u.id]);
	for (const d of b.departments || []) await q('insert into user_departments values ($1,$2) on conflict do nothing', [u.id, d]);
	await audit(c.user.email, b.id ? 'user.edit' : 'user.add', { entity: 'user', entityId: u.id, before, after: { email: u.email, name: b.name, role: b.role, active: b.active, departments: b.departments, password: b.password ? '(changed)' : undefined }, ip: c.ip });
	return u;
});

// ── Logs ────────────────────────────────────────────────────────────────────
const LOGS: Record<string, { table: string; cols: string[]; text: string[]; filters: Record<string, string> }> = {
	runs: { table: 'runs', cols: ['id', 'kind', 'started_at', 'finished_at', 'status', 'mailboxes', 'stats', 'error', 'tokens_in', 'tokens_out', 'cost', 'started_by'], text: ['error', 'started_by'], filters: { status: 'status', kind: 'kind' } },
	emails: { table: 'email_log', cols: ['id', 'at', 'run_id', 'mailbox_id', 'email_id', 'subject', 'status', 'reason'], text: ['subject', 'reason'], filters: { status: 'status', run: 'run_id', mailbox: 'mailbox_id' } },
	audit: { table: 'audit_log', cols: ['id', 'at', 'actor', 'action', 'entity', 'entity_id', 'before', 'after', 'reason', 'ip'], text: ['actor', 'action', 'entity_id', 'reason'], filters: { action: 'action', actor: 'actor', entity: 'entity' } },
	errors: { table: 'error_log', cols: ['id', 'at', 'source', 'level', 'message', 'detail', 'run_id'], text: ['message'], filters: { source: 'source', level: 'level' } },
	alerts: { table: 'alerts', cols: ['id', 'created_at', 'issue_id', 'kind', 'channels', 'recipients', 'status', 'error'], text: ['error', 'kind'], filters: { status: 'status', kind: 'kind' } },
	verification: { table: 'verification_results', cols: ['id', 'at', 'email_id', 'record_kind', 'record_id', 'verdict', 'reason', 'final_confidence', 'checks', 'candidate'], text: ['reason'], filters: { verdict: 'verdict', kind: 'record_kind' } },
};
async function logQuery(kind: string, url: URL, limit?: number) {
	const L = LOGS[kind];
	if (!L) throw new HttpError(404, 'Unknown log');
	const params: unknown[] = [];
	const where: string[] = ['true'];
	const tcol = L.cols.includes('at') ? 'at' : L.cols.includes('started_at') ? 'started_at' : 'created_at';
	for (const [qk, col] of Object.entries(L.filters)) if (url.searchParams.get(qk)) { params.push(url.searchParams.get(qk)); where.push(`${col}::text = $${params.length}`); }
	if (url.searchParams.get('from')) { params.push(url.searchParams.get('from')); where.push(`${tcol} >= $${params.length}::date`); }
	if (url.searchParams.get('to')) { params.push(url.searchParams.get('to')); where.push(`${tcol} < $${params.length}::date + 1`); }
	if (url.searchParams.get('q')) { params.push(`%${url.searchParams.get('q')}%`); where.push(`(${L.text.map((t) => `${t}::text ilike $${params.length}`).join(' or ')})`); }
	const pg = page(url, 500);
	const total = (await one<{ n: number }>(`select count(*)::int n from ${L.table} where ${where.join(' and ')}`, params))!.n;
	const items = await q<any>(`select ${L.cols.join(', ')} from ${L.table} where ${where.join(' and ')} order by id desc limit ${limit || pg.pageSize} offset ${limit ? 0 : pg.offset}`, params);
	return { items, total, page: pg.page, pageSize: pg.pageSize, cols: L.cols };
}
route('GET', '/api/admin/logs/:kind', { summary: 'Search a log: runs, emails, audit, errors, alerts, verification', tag: 'Logs', access: 'admin', query: ['q', 'from', 'to', 'status', 'kind', 'action', 'actor', 'source', 'verdict', 'run', 'mailbox', 'page', 'pageSize'] }, async (c) => logQuery(c.params.kind, c.url));
route('GET', '/api/admin/logs/:kind/export', { summary: 'Export a log as CSV', tag: 'Logs', access: 'admin' }, async (c) => {
	const r = await logQuery(c.params.kind, c.url, 100000);
	await audit(c.user.email, 'log.export', { entity: 'log', entityId: c.params.kind, after: { rows: r.items.length }, ip: c.ip });
	return csvResponse(`${c.params.kind}-log.csv`, csv(r.items, r.cols.map((k) => ({ key: k, label: k }))));
});

void json;

/** The JSON API used by the web app. Every route needs a signed-in user; settings, users and data need an admin. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { q, one } from './db';
import { currentUser, login, logoutCookie, hashPassword, type User } from './auth';
import { getSettings, saveSettings, sealSecret, audit, type AllSettings } from './settings';
import { aiStatus, listModels, testAi, PRESET_MODELS, clearAiPause } from './ai/llm';
import { testMailbox, microsoftConfigured } from './mail/graph';
import { importCsv } from './mail/csvImport';
import { localDay } from './mail/ingest';
import { analyseThread } from './analysis/threads';
import { persistentIssues, entityTimeline, repeatOffenders, reportStickiness, DIMENSIONS } from './analysis/issues';
import { readReport, readPendingReports, acceptCheck } from './analysis/reportReading';
import { getRules, saveRules, reapplyDimensions, resetRules, DEFAULT_RULES } from './rules';
import { MAX_EMAIL_DAYS } from './settings';
import { buildDigest } from './analysis/digest';
import { dataNow, evaluateAlerts } from './analysis/alerts';
import { CATEGORIES } from './analysis/categories';
import { resetFamilies, refreshEntityKeys } from './analysis/families';
import { listDocs, saveDoc, topicKeys } from './kb/kb';
import { seedKnowledge } from './setup';
import { runTick, workerState, purgeOldEmails } from './worker';
import { heartbeat, robots, mailHealth, dataQuality, learnSchedules } from './analysis/health';
import { scorecard, responses, unknownPeople, titleCase } from './analysis/accountability';
import { customers, detention, yard, pipeline, drift, groupHealth, departmentReport, departmentsFor, DEPARTMENTS } from './analysis/business';

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const bad = (msg: string, status = 400) => json({ error: msg }, status);
class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

type Ctx = { req: Request; url: URL; user: User; params: Record<string, string>; body: () => Promise<any> };
type Handler = (c: Ctx) => Promise<Response | unknown>;
const routes: { method: string; re: RegExp; keys: string[]; admin: boolean; h: Handler }[] = [];
function route(method: string, pattern: string, h: Handler, admin = false) {
	const keys: string[] = [];
	const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
	routes.push({ method, re, keys, admin, h });
}
const admin = (method: string, pattern: string, h: Handler) => route(method, pattern, h, true);

/** Date range from ?from=&to= (YYYY-MM-DD); default: the 30 days up to the latest data. */
async function range(url: URL) {
	const tz = (await getSettings()).general.timezone;
	const to = url.searchParams.get('to') || localDay(await dataNow(), tz);
	const from = url.searchParams.get('from') || new Date(new Date(to).getTime() - 29 * 86400_000).toISOString().slice(0, 10);
	return { from, to, tz };
}
const csv = (rows: any[], cols: string[]) => [cols.join(','), ...rows.map((r) => cols.map((c) => { const v = r[c] == null ? '' : typeof r[c] === 'object' ? JSON.stringify(r[c]) : String(r[c]); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(','))].join('\n');
const csvResponse = (name: string, text: string) => new Response(text, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` } });

// ── Overview ────────────────────────────────────────────────────────────────
route('GET', '/api/overview', async ({ url }) => {
	const { from, to, tz } = await range(url);
	const totals = await one<any>(`select count(*)::int emails, count(*) filter (where is_system)::int reports, count(*) filter (where not is_system)::int people,
		count(distinct thread_id)::int conversations from messages where date(sent_at at time zone $3) between $1::date and $2::date`, [from, to, tz]);
	const lines = await one<any>(`select count(*)::int lines, count(*) filter (where rf.kind='exception')::int exception_lines
		from report_rows r join report_families rf on rf.key=r.family_key where r.day between $1::date and $2::date`, [from, to]);
	const daily = await q<any>(`select day, count(*)::int lines, count(*) filter (where rf.kind='exception')::int exceptions
		from report_rows r join report_families rf on rf.key=r.family_key where r.day between $1::date and $2::date group by day order by day`, [from, to]);
	const dailyEmails = await q<any>(`select date(sent_at at time zone $3)::text as day, count(*) filter (where is_system)::int reports, count(*) filter (where not is_system)::int people
		from messages where date(sent_at at time zone $3) between $1::date and $2::date group by 1 order by 1`, [from, to, tz]);
	const byCategory = await q<any>(`select rf.category, count(distinct r.message_id)::int emails, count(*)::int lines
		from report_rows r join report_families rf on rf.key=r.family_key where r.day between $1::date and $2::date group by 1 order by 3 desc`, [from, to]);
	const topFamilies = await q<any>(`select rf.key, rf.name, rf.category, rf.kind, count(distinct m.id)::int emails, coalesce(sum(m.row_count),0)::int lines
		from messages m join report_families rf on rf.key=m.family_key where date(m.sent_at at time zone $3) between $1::date and $2::date
		group by 1,2,3,4 order by emails desc limit 12`, [from, to, tz]);
	const issues = await persistentIssues({ from, to, minDays: 3, openOnly: true, limit: 8 });
	const rag = await q<any>(`select coalesce(reviewed_rag, rag, 'pending') rag, count(*)::int n from threads where date(last_at at time zone $3) between $1::date and $2::date group by 1`, [from, to, tz]);
	const alerts = await one<any>(`select count(*) filter (where acknowledged_at is null)::int open, count(*)::int total from alerts where created_at > now() - interval '30 days'`);
	const digest = await one<any>('select day, narrative, model from digests order by day desc limit 1');
	const recipients = await one<any>(`select count(*)::int deliveries from (select unnest(string_to_array(to_addrs || case when cc_addrs<>'' then '; ' || cc_addrs else '' end, '; ')) from messages where is_system and date(sent_at at time zone $3) between $1::date and $2::date) x`, [from, to, tz]);
	return { from, to, totals, lines, daily, dailyEmails, byCategory, topFamilies, issues, rag, alerts, digest, recipients, categories: CATEGORIES };
});

// ── Reports (system-generated) ────────────────────────────────────────────
route('GET', '/api/reports', async ({ url }) => {
	const { from, to, tz } = await range(url);
	const cat = url.searchParams.get('category');
	const rows = await q<any>(`
		select rf.key, rf.name, rf.category, rf.kind, rf.action_required, rf.entity_column, rf.enabled,
			count(m.id)::int emails, coalesce(sum(m.row_count),0)::int lines, max(m.sent_at) last_at,
			count(distinct date(m.sent_at at time zone $3))::int days,
			array_agg(distinct m.team) filter (where m.team is not null) teams
		from report_families rf join messages m on m.family_key=rf.key and date(m.sent_at at time zone $3) between $1::date and $2::date
		where ($4::text is null or rf.category=$4) group by rf.key order by emails desc`, [from, to, tz, cat]);
	const spark = await q<any>(`select family_key, day, count(*)::int n from report_rows where day between $1::date and $2::date group by 1,2`, [from, to]);
	const sp = new Map<string, Record<string, number>>();
	for (const s of spark) { const m = sp.get(s.family_key) || {}; m[s.day] = s.n; sp.set(s.family_key, m); }
	return { from, to, families: rows.map((r) => ({ ...r, spark: sp.get(r.key) || {} })), categories: CATEGORIES };
});

route('GET', '/api/reports/:key', async ({ url, params }) => {
	const { from, to, tz } = await range(url);
	const key = decodeURIComponent(params.key);
	const fam = await one<any>('select * from report_families where key=$1', [key]);
	if (!fam) throw new HttpError(404, 'Report not found');
	const daily = await q<any>(`select d::date::text as day, coalesce(e.emails,0)::int emails, coalesce(r.lines,0)::int lines
		from generate_series($1::date, $2::date, interval '1 day') d
		left join (select date(sent_at at time zone $4) as day, count(*) emails from messages where family_key=$3 group by 1) e on e.day=d::date
		left join (select day, count(*) lines from report_rows where family_key=$3 group by 1) r on r.day=d::date order by d`, [from, to, key, tz]);
	const byTeam = await q<any>(`select coalesce(team,'—') team, coalesce(division,'—') division, count(*)::int emails, coalesce(sum(row_count),0)::int lines
		from messages where family_key=$3 and date(sent_at at time zone $4) between $1::date and $2::date group by 1,2 order by 4 desc`, [from, to, key, tz]);
	const byPerson = await q<any>(`select person, count(*)::int emails, coalesce(sum(row_count),0)::int lines from messages
		where family_key=$3 and person is not null and date(sent_at at time zone $4) between $1::date and $2::date group by 1 order by 3 desc limit 40`, [from, to, key, tz]);
	const hours = await q<any>(`select extract(hour from sent_at at time zone $4)::int h, count(*)::int n from messages where family_key=$3 and date(sent_at at time zone $4) between $1::date and $2::date group by 1 order by 1`, [from, to, key, tz]);
	const recipients = await q<any>(`select a addr, count(*)::int n from messages, unnest(string_to_array(to_addrs, '; ')) a where family_key=$3 and date(sent_at at time zone $4) between $1::date and $2::date group by 1 order by 2 desc limit 15`, [from, to, key, tz]);
	const issues = fam.entity_column ? await persistentIssues({ from, to, family: key, minDays: 1, limit: 200 }) : [];
	const latest = await one<any>(`select id, subject, sent_at, team, person, subject_count, row_count from messages where family_key=$1 order by sent_at desc limit 1`, [key]);
	const latestRows = latest ? await q<any>('select entity_key, cells from report_rows where message_id=$1 order by id limit 200', [latest.id]) : [];
	const ai = await one<any>(`select count(*) filter (where ai_status in ('done','cached'))::int read, count(*) filter (where ai_status='pending')::int pending,
		count(*) filter (where ai_reading->>'severity'='red')::int red, count(*) filter (where ai_reading->>'severity'='amber')::int amber, count(*) filter (where ai_reading->>'severity'='green')::int green
		from messages where family_key=$3 and date(sent_at at time zone $4) between $1::date and $2::date`, [from, to, key, tz]);
	const readings = await q<any>(`select id, sent_at, team, person, ai_reading->>'summary' summary, ai_reading->>'severity' severity, ai_reading->>'severity_reason' reason, ai_reading->'notable' notable, ai_reading->'data_errors' data_errors
		from messages where family_key=$1 and ai_status in ('done','cached') order by sent_at desc limit 8`, [key]);
	const checks = await q<any>('select * from ai_checks where family_key=$1 and resolved_at is null order by last_seen desc', [key]);
	return { from, to, family: fam, daily, byTeam, byPerson, hours, recipients, issues, latest, latestRows, ai, readings, checks };
});

route('GET', '/api/reports/:key/messages', async ({ url, params }) => {
	const { from, to, tz } = await range(url);
	return q<any>(`select id, subject, sent_at, team, division, person, subject_count, row_count, ai_reading->>'severity' ai_severity from messages
		where family_key=$1 and date(sent_at at time zone $4) between $2::date and $3::date order by sent_at desc limit 300`, [decodeURIComponent(params.key), from, to, tz]);
});

route('GET', '/api/reports/:key/rows.csv', async ({ url, params }) => {
	const { from, to } = await range(url);
	const key = decodeURIComponent(params.key);
	const rows = await q<any>('select r.sent_at, r.team, r.division, r.entity_key, r.cells from report_rows r where family_key=$1 and day between $2::date and $3::date order by sent_at limit 100000', [key, from, to]);
	const cols = [...new Set(rows.flatMap((r) => Object.keys(r.cells)))];
	const flat = rows.map((r) => ({ sent_at: new Date(r.sent_at).toISOString(), team: r.team, division: r.division, key: r.entity_key, ...r.cells }));
	return csvResponse(`${key.replace(/[^a-z0-9]+/gi, '_').slice(0, 50)}_${from}_${to}.csv`, csv(flat, ['sent_at', 'team', 'division', 'key', ...cols]));
});

route('GET', '/api/messages/:id', async ({ params }) => {
	const m = await one<any>(`select m.*, mb.address mailbox, rf.name family_name, rf.columns from messages m left join mailboxes mb on mb.id=m.mailbox_id
		left join report_families rf on rf.key=m.family_key where m.id=$1`, [params.id]);
	if (!m) throw new HttpError(404, 'Not found');
	const rows = await q<any>('select entity_key, cells from report_rows where message_id=$1 order by id', [params.id]);
	return { ...m, rows };
});

route('POST', '/api/messages/:id/read', async ({ params }) => {
	await q("update messages set ai_status='pending' where id=$1 and family_key is not null and purged_at is null", [params.id]);
	return { result: await readReport(Number(params.id)) };
});

// ── Persistent issues ────────────────────────────────────────────────────────
route('GET', '/api/issues', async ({ url }) => {
	const { from, to } = await range(url);
	const p = url.searchParams;
	return { from, to, issues: await persistentIssues({ from, to, category: p.get('category') || undefined, family: p.get('family') || undefined, team: p.get('team') || undefined, q: p.get('q') || undefined, minDays: Number(p.get('minDays') || 3), openOnly: p.get('open') === '1', statusLists: p.get('statusLists') === '1', limit: 500 }) };
});
route('GET', '/api/issues.csv', async ({ url }) => {
	const { from, to } = await range(url);
	const p = url.searchParams;
	const rows = await persistentIssues({ from, to, category: p.get('category') || undefined, minDays: Number(p.get('minDays') || 3), openOnly: p.get('open') === '1', limit: 20000 });
	return csvResponse(`persistent_issues_${from}_${to}.csv`, csv(rows, ['entity_key', 'family_name', 'category', 'days', 'hits', 'first_day', 'last_day', 'open', 'team', 'division', 'person', 'last_cells']));
});
route('GET', '/api/entity', async ({ url }) => {
	const { from, to } = await range(url);
	return entityTimeline(url.searchParams.get('key') || '', from, to, url.searchParams.get('dim') || undefined);
});
route('GET', '/api/offenders', async ({ url }) => {
	const { from, to } = await range(url);
	const p = url.searchParams;
	const dim = p.get('dim') || 'truck';
	return { from, to, dim, dimensions: Object.entries(DIMENSIONS).map(([key, v]) => ({ key, label: v.label })),
		offenders: await repeatOffenders({ from, to, dim, category: p.get('category') || undefined, family: p.get('family') || undefined, statusLists: p.get('statusLists') === '1', minDays: Number(p.get('minDays') || 2), q: p.get('q') || undefined, limit: 300 }) };
});
route('GET', '/api/offenders.csv', async ({ url }) => {
	const { from, to } = await range(url);
	const p = url.searchParams;
	const dim = p.get('dim') || 'truck';
	const rows = await repeatOffenders({ from, to, dim, category: p.get('category') || undefined, statusLists: p.get('statusLists') === '1', minDays: Number(p.get('minDays') || 2), limit: 20000 });
	return csvResponse(`repeat_${dim}_${from}_${to}.csv`, csv(rows.map((r) => ({ ...r, reports_list: r.reports_list.map((x: any) => `${x.name} (${x.lines})`).join('; ') })), ['value', 'days', 'reports', 'items', 'lines', 'first_day', 'last_day', 'open', 'trend', 'lines_last7', 'lines_prev7', 'team', 'person', 'reports_list']));
});
route('GET', '/api/stickiness', async ({ url }) => {
	const { from, to } = await range(url);
	return { from, to, reports: await reportStickiness(from, to, url.searchParams.get('statusLists') === '1') };
});

// ── System health (skills S02 to S05, S19) ──────────────────────────────────
route('GET', '/api/health/heartbeat', async ({ url }) => {
	const { from, to } = await range(url);
	const r = await heartbeat(from, to);
	return { ...r, rows: url.searchParams.get('day') ? r.rows.filter((x) => x.day === url.searchParams.get('day')) : r.rows.filter((x) => x.day === to) };
});
admin('POST', '/api/health/learn', async ({ user }) => { const n = await learnSchedules(); await audit(user.email, 'learn_schedules', String(n)); return { learned: n }; });
route('GET', '/api/health/robots', async ({ url }) => { const { from, to } = await range(url); return robots(from, to); });
route('GET', '/api/health/mail', async ({ url }) => { const { from, to } = await range(url); return mailHealth(from, to); });
route('GET', '/api/health/quality', async ({ url }) => { const { from, to } = await range(url); return dataQuality(from, to); });
route('GET', '/api/health/summary', async ({ url }) => {
	const { from, to } = await range(url);
	const [hb, rb, ml, dq] = await Promise.all([heartbeat(from, to), robots(from, to), mailHealth(from, to), dataQuality(from, to)]);
	return {
		from, to,
		heartbeat: { due: hb.perDay.reduce((s, d) => s + d.due, 0), missing: hb.perDay.reduce((s, d) => s + d.missing, 0), late: hb.perDay.reduce((s, d) => s + d.late, 0), gaps: hb.perDay.reduce((s, d) => s + d.gaps, 0), batch_days: hb.perDay.filter((d) => d.batch_failure).map((d) => d.day) },
		robots: rb.totals, mail: { bounced: ml.bounces.length, away: ml.away.length, leavers: ml.leavers.length, overloaded: ml.overloaded }, quality: { score: dq.score, problem_lines: dq.problem_lines },
	};
});

// ── Accountability (S06, S07, S18) ──────────────────────────────────────────
route('GET', '/api/accountability/scorecard', async ({ url }) => {
	const { from, to } = await range(url);
	const p = url.searchParams;
	return scorecard({ from, to, family: p.get('family') || undefined, team: p.get('team') || undefined, person: p.get('person') || undefined });
});
route('GET', '/api/accountability/scorecard.csv', async ({ url }) => {
	const { from, to } = await range(url);
	const r = await scorecard({ from, to });
	return csvResponse(`scorecard_${from}_${to}.csv`, csv(r.lines, ['name', 'team', 'family_name', 'lines', 'days', 'items', 'open_items', 'oldest_open_days', 'lines_last7', 'lines_prev7', 'trend', 'top_repeat', 'new_to_report', 'first_day', 'last_day']));
});
route('GET', '/api/accountability/responses', async ({ url }) => { const { from, to, tz } = await range(url); return responses(from, to, tz); });

// ── Business health (S08, S10 to S17) ───────────────────────────────────────
route('GET', '/api/business/customers', async ({ url }) => { const { from, to } = await range(url); return customers(from, to); });
route('GET', '/api/business/detention', async ({ url }) => { const { from, to } = await range(url); return detention(from, to); });
route('GET', '/api/business/detention.csv', async ({ url }) => {
	const { from, to } = await range(url);
	const r = await detention(from, to);
	return csvResponse(`detention_candidates_${from}_${to}.csv`, csv(r.orders, ['customer', 'order_no', 'max_wait_h', 'stop_type', 'division', 'team', 'first_day', 'last_day']));
});
route('GET', '/api/business/yard', async ({ url }) => { const { from, to } = await range(url); return yard(from, to); });
route('GET', '/api/business/pipeline', async ({ url }) => { const { to } = await range(url); return pipeline(to, Number(url.searchParams.get('weeks') || 8)); });
route('GET', '/api/business/drift', async ({ url }) => { const { to } = await range(url); return { to, reports: await drift(to) }; });
route('GET', '/api/departments', async ({ url }) => {
	const { to } = await range(url);
	const latest = await q<any>('select distinct on (department) department, day::text, model, created_at from health_reports order by department, day desc');
	return { to, departments: departmentsFor().map((d) => ({ ...d, latest: latest.find((l) => l.department === d.key) || null })) };
});
route('GET', '/api/departments/:key', async ({ url, params }) => {
	const { to } = await range(url);
	const d = DEPARTMENTS.find((x) => x.key === params.key);
	if (!d) throw new HttpError(404, 'Unknown department');
	const reports = await q<any>('select id, day::text, narrative, model, created_at from health_reports where department=$1 order by day desc limit 12', [d.key]);
	return { to, department: d, reports: await groupHealth(d.categories, to), history: reports };
});
route('POST', '/api/departments/:key/report', async ({ url, params, user }) => {
	const { to } = await range(url);
	await audit(user.email, 'health_report', `${params.key} ${to}`);
	return departmentReport(params.key, to);
});

// ── People directory ────────────────────────────────────────────────────────
route('GET', '/api/people', async ({ url }) => {
	const { from, to } = await range(url);
	return { people: await q<any>('select * from people order by active desc, name'), unknown: await unknownPeople(from, to) };
});
const personFields = (b: any) => [b.name?.trim(), b.email?.trim().toLowerCase() || null, Array.isArray(b.aliases) ? b.aliases.map((x: string) => x.trim()).filter(Boolean) : String(b.aliases || '').split(/[;,]/).map((x) => x.trim()).filter(Boolean),
	b.role || '', b.team || '', b.division || '', b.manager || '', b.deputy || '', b.active !== false, b.left_on || null, b.notes || ''];
admin('POST', '/api/people', async ({ body, user }) => {
	const b = await body();
	if (!b.name?.trim()) throw new HttpError(400, 'Name is required');
	const r = await one<any>(`insert into people (name, email, aliases, role, team, division, manager, deputy, active, left_on, notes, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`, [...personFields(b), user.email]);
	await audit(user.email, 'person_add', b.name);
	return r;
});
admin('PATCH', '/api/people/:id', async ({ params, body, user }) => {
	const b = await body();
	const r = await one<any>(`update people set name=$2, email=$3, aliases=$4, role=$5, team=$6, division=$7, manager=$8, deputy=$9, active=$10, left_on=$11, notes=$12, updated_at=now(), updated_by=$13 where id=$1 returning *`, [params.id, ...personFields(b), user.email]);
	await audit(user.email, 'person_edit', b.name);
	return r;
});
admin('DELETE', '/api/people/:id', async ({ params, user }) => { await q('delete from people where id=$1', [params.id]); await audit(user.email, 'person_delete', params.id); return { ok: true }; });
/** Paste lines "name, email, role, team, division, manager" (a header line is skipped). Existing names are updated. */
admin('POST', '/api/people/import', async ({ body, user }) => {
	const b = await body();
	let added = 0, updated = 0;
	for (const line of String(b.text || '').split(/\r?\n/)) {
		const c = line.split(/\t|,/).map((x) => x.trim());
		if (!c[0] || /^name$/i.test(c[0])) continue;
		const f = personFields({ name: titleCase(c[0]), email: c[1], role: c[2], team: c[3], division: c[4], manager: c[5] });
		const ex = await one<any>('select id from people where lower(name)=lower($1)', [f[0]]);
		if (ex) { await q('update people set email=coalesce($2,email), role=$3, team=$4, division=$5, manager=$6, updated_at=now(), updated_by=$7 where id=$1', [ex.id, f[1], f[3], f[4], f[5], f[6], user.email]); updated++; }
		else { await q('insert into people (name, email, aliases, role, team, division, manager, deputy, active, left_on, notes, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [...f, user.email]); added++; }
	}
	await audit(user.email, 'people_import', `${added} added, ${updated} updated`);
	return { added, updated };
});

// ── Conversations ────────────────────────────────────────────────────────────
route('GET', '/api/conversations', async ({ url }) => {
	const { from, to, tz } = await range(url);
	const p = url.searchParams;
	const params: any[] = [from, to, tz];
	const where = ['date(t.last_at at time zone $3) between $1::date and $2::date'];
	const add = (sql: string, v: any) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
	if (p.get('rag')) add("coalesce(t.reviewed_rag, t.rag, 'pending') = ?", p.get('rag'));
	if (p.get('topic')) add('coalesce(t.reviewed_topic, t.topic) = ?', p.get('topic'));
	if (p.get('mailbox')) add('t.mailbox_id = ?', Number(p.get('mailbox')));
	if (p.get('state')) add('t.customer_state = ?', p.get('state'));
	if (p.get('q')) add("(t.subject ilike ? or t.summary ilike ? or t.external_party ilike ? or exists (select 1 from messages m where m.thread_id=t.id and m.body_text ilike ?))".replace(/\?/g, () => `$${params.length + 1}`), `%${p.get('q')}%`);
	const rows = await q<any>(`select t.id, t.subject, t.first_at, t.last_at, t.message_count, t.external_party, t.summary, t.sentiment, coalesce(t.reviewed_rag, t.rag) rag, t.rag_reason,
		t.customer_state, coalesce(t.reviewed_topic, t.topic) topic, t.tags, t.needs_analysis, mb.address mailbox, (t.reviewed_by is not null) reviewed,
		(select count(*)::int from action_items a where a.thread_id=t.id and a.status='open') open_actions
		from threads t left join mailboxes mb on mb.id=t.mailbox_id where ${where.join(' and ')} order by t.last_at desc limit 500`, params);
	return { from, to, conversations: rows, topics: await topicKeys() };
});
route('GET', '/api/conversations/:id', async ({ params }) => {
	const t = await one<any>('select t.*, mb.address mailbox from threads t left join mailboxes mb on mb.id=t.mailbox_id where t.id=$1', [params.id]);
	if (!t) throw new HttpError(404, 'Not found');
	const messages = await q<any>('select id, sent_at, folder, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachment_names from messages where thread_id=$1 order by sent_at', [params.id]);
	const actions = await q<any>('select * from action_items where thread_id=$1 order by id', [params.id]);
	return { ...t, messages, actions, topics: await topicKeys() };
});
route('POST', '/api/conversations/:id/review', async ({ params, body, user }) => {
	const b = await body();
	await q('update threads set reviewed_rag=$2, reviewed_topic=$3, reviewed_by=$4, reviewed_at=now() where id=$1', [params.id, b.rag || null, b.topic || null, user.email]);
	await audit(user.email, 'review_conversation', `${params.id}: ${b.rag || ''} ${b.topic || ''}`);
	return { ok: true };
});
route('POST', '/api/conversations/:id/reanalyse', async ({ params }) => ({ result: await analyseThread(Number(params.id)) }));
route('POST', '/api/actions/:id', async ({ params, body }) => {
	const b = await body();
	await q('update action_items set status=$2 where id=$1', [params.id, b.status === 'done' ? 'done' : 'open']);
	return { ok: true };
});
route('GET', '/api/conversations.csv', async ({ url }) => {
	const { from, to, tz } = await range(url);
	const rows = await q<any>(`select id, subject, external_party, first_at, last_at, message_count, coalesce(reviewed_rag, rag) rag, rag_reason, sentiment, customer_state, coalesce(reviewed_topic, topic) topic, summary
		from threads where date(last_at at time zone $3) between $1::date and $2::date order by last_at desc`, [from, to, tz]);
	return csvResponse(`conversations_${from}_${to}.csv`, csv(rows, Object.keys(rows[0] || { id: 1 })));
});

// ── Alerts ──────────────────────────────────────────────────────────────────
route('GET', '/api/alerts', async ({ url }) => {
	const status = url.searchParams.get('status') || 'open';
	const rule = url.searchParams.get('rule');
	const rows = await q<any>(`select * from alerts where ($1='all' or ($1='open' and acknowledged_at is null) or ($1='done' and acknowledged_at is not null))
		and ($2::text is null or rule=$2) order by created_at desc limit 500`, [status, rule]);
	const counts = await q<any>('select rule, count(*) filter (where acknowledged_at is null)::int open, count(*)::int total, count(*) filter (where useful=false)::int not_needed, count(*) filter (where useful)::int useful from alerts group by rule');
	return { alerts: rows, counts };
});
route('POST', '/api/alerts/:id/ack', async ({ params, body, user }) => {
	const b = await body();
	await q('update alerts set acknowledged_at=now(), acknowledged_by=$2, useful=$3 where id=$1', [params.id, user.email, b.useful ?? null]);
	return { ok: true };
});
route('POST', '/api/alerts/ack-all', async ({ body, user }) => {
	const b = await body();
	await q('update alerts set acknowledged_at=now(), acknowledged_by=$1 where acknowledged_at is null and ($2::text is null or rule=$2)', [user.email, b.rule || null]);
	return { ok: true };
});

// ── Daily briefing ──────────────────────────────────────────────────────────
route('GET', '/api/digests', async () => q<any>('select id, day::text, narrative, model, created_at, stats from digests order by day desc limit 60'));
route('POST', '/api/digests/run', async ({ body, user }) => {
	const b = await body();
	const tz = (await getSettings()).general.timezone;
	const day = b.day || localDay(new Date((await dataNow()).getTime() - 86400_000), tz);
	await audit(user.email, 'digest', day);
	return buildDigest(day);
});

// ── Knowledge & Skills ──────────────────────────────────────────────────────
route('GET', '/api/kb', async () => ({ docs: await listDocs() }));
route('GET', '/api/kb/:id/versions', async ({ params }) => q<any>('select id, created_at, created_by, body from kb_versions where doc_id=$1 order by id desc limit 30', [params.id]));
admin('POST', '/api/kb', async ({ body, user }) => saveDoc(null, await body(), user.email));
admin('PATCH', '/api/kb/:id', async ({ params, body, user }) => { const d = await saveDoc(Number(params.id), await body(), user.email); await audit(user.email, 'kb_save', d.slug); return d; });
admin('DELETE', '/api/kb/:id', async ({ params, user }) => { await q('delete from kb_docs where id=$1', [params.id]); await audit(user.email, 'kb_delete', params.id); return { ok: true }; });
admin('POST', '/api/kb/reset', async ({ user }) => { await seedKnowledge(true); await audit(user.email, 'kb_reset'); return { ok: true }; });

route('GET', '/api/catalogue', async () => ({
	families: await q<any>(`select rf.*, (select count(*)::int from messages m where m.family_key=rf.key) emails, (select max(sent_at) from messages m where m.family_key=rf.key) last_at from report_families rf order by emails desc`),
	categories: CATEGORIES,
}));
admin('PATCH', '/api/catalogue/:key', async ({ params, body, user }) => {
	const key = decodeURIComponent(params.key);
	const b = await body();
	const before = await one<any>('select entity_column from report_families where key=$1', [key]);
	await q(`update report_families set name=coalesce($2,name), category=coalesce($3,category), kind=coalesce($4,kind), entity_column=case when $5::boolean then nullif($6,'') else entity_column end,
		description=coalesce($7,description), enabled=coalesce($8,enabled), alert=coalesce($9,alert), status_list=coalesce($10,status_list),
		stuck_days=case when $11::boolean then $12::int else stuck_days end, ai_read=coalesce($13,ai_read),
		source=case when source in ('auto','auto-failed') then 'edited' else source end where key=$1`,
		[key, b.name ?? null, b.category ?? null, b.kind ?? null, 'entity_column' in b, b.entity_column ?? '', b.description ?? null, b.enabled ?? null, b.alert ?? null,
			b.status_list ?? null, 'stuck_days' in b, b.stuck_days ? Math.max(1, Math.min(90, Number(b.stuck_days))) : null, b.ai_read ?? null]);
	// owner, schedule and service level (skills S02, S09, S21)
	const sets: string[] = [];
	const vals: any[] = [key];
	const set = (col: string, v: any) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
	if ('owner' in b) set('owner', b.owner || null);
	if ('escalate_to' in b) set('escalate_to', b.escalate_to || null);
	if ('zero_silent' in b) set('zero_silent', b.zero_silent === null ? null : !!b.zero_silent);
	if ('sla_hours' in b) set('sla_hours', b.sla_hours === '' || b.sla_hours == null ? null : Number(b.sla_hours));
	if ('in_use' in b) set('in_use', !!b.in_use);
	if ('schedule_override' in b) set('schedule_override', b.schedule_override && b.schedule_override.cadence ? b.schedule_override : null);
	if (sets.length) await q(`update report_families set ${sets.join(', ')} where key=$1`, vals);
	if ('entity_column' in b && (before?.entity_column || '') !== (b.entity_column || '')) await refreshEntityKeys(key);
	resetFamilies();
	await audit(user.email, 'catalogue_edit', `${key}: ${JSON.stringify(b)}`);
	return { ok: true };
});

// ── Rules ───────────────────────────────────────────────────────────────────
route('GET', '/api/rules', async () => {
	const s = await getSettings(true);
	const checks = await one<any>("select count(*) filter (where resolved_at is null)::int open, count(*)::int total from ai_checks");
	return { rules: await getRules(true), defaults: DEFAULT_RULES, alerts: s.alerts, general: { systemSenders: s.general.systemSenders }, categories: CATEGORIES, checks };
});
admin('PUT', '/api/rules', async ({ body, user }) => {
	const b = await body();
	const before = await getRules(true);
	const saved = await saveRules({ ...before, ...b }, user.email);
	let reapplied = 0;
	if (JSON.stringify(before.dimensions) !== JSON.stringify(saved.dimensions) || before.placeholderValues !== saved.placeholderValues) reapplied = await reapplyDimensions();
	await audit(user.email, 'rules_save', Object.keys(b).join(', '));
	return { rules: saved, reapplied };
});
admin('POST', '/api/rules/reset', async ({ user }) => {
	await q("delete from settings where key='rules'");
	resetRules();
	const reapplied = await reapplyDimensions();
	await audit(user.email, 'rules_reset');
	return { rules: await getRules(true), reapplied };
});
admin('POST', '/api/rules/reapply', async ({ user }) => {
	const n = await reapplyDimensions();
	await audit(user.email, 'rules_reapply', String(n));
	return { reapplied: n };
});
route('GET', '/api/rules/checks', async ({ url }) => {
	const status = url.searchParams.get('status') || 'open';
	return q<any>(`select c.*, rf.name family_name, rf.category from ai_checks c left join report_families rf on rf.key=c.family_key
		where ($1='all' or ($1='open' and c.resolved_at is null) or ($1='done' and c.resolved_at is not null)) order by c.resolved_at nulls first, c.occurrences desc, c.last_seen desc limit 500`, [status]);
});
admin('POST', '/api/rules/checks/:id/accept', async ({ params, user }) => {
	await acceptCheck(Number(params.id), user.email);
	await audit(user.email, 'ai_check_accept', params.id);
	return { ok: true };
});
admin('POST', '/api/rules/checks/:id/dismiss', async ({ params, user }) => {
	await q("update ai_checks set resolved_at=now(), resolved_by=$2, resolution='dismissed' where id=$1", [params.id, user.email]);
	await audit(user.email, 'ai_check_dismiss', params.id);
	return { ok: true };
});

// ── Settings ────────────────────────────────────────────────────────────────
function publicSettings(s: AllSettings) {
	return { ...s, ai: { ...s.ai, anthropicKeyEnc: undefined, geminiKeyEnc: undefined, hasAnthropicKey: !!(s.ai.anthropicKeyEnc || process.env.ANTHROPIC_API_KEY), hasGeminiKey: !!(s.ai.geminiKeyEnc || process.env.GEMINI_API_KEY) },
		microsoft: { ...s.microsoft, clientSecretEnc: undefined, hasClientSecret: !!(s.microsoft.clientSecretEnc || process.env.MS_CLIENT_SECRET) } };
}
route('GET', '/api/settings', async () => ({ settings: publicSettings(await getSettings(true)), presets: PRESET_MODELS, aiStatus: aiStatus() }));
admin('PATCH', '/api/settings/:group', async ({ params, body, user }) => {
	const g = params.group as keyof AllSettings;
	const b = await body();
	if (!['general', 'sync', 'microsoft', 'ai', 'alerts', 'digest', 'retention'].includes(g)) throw new HttpError(400, 'Unknown settings group');
	if (g === 'ai') {
		if (typeof b.anthropicKey === 'string') { if (b.anthropicKey) b.anthropicKeyEnc = sealSecret(b.anthropicKey.trim()); delete b.anthropicKey; }
		if (typeof b.geminiKey === 'string') { if (b.geminiKey) b.geminiKeyEnc = sealSecret(b.geminiKey.trim()); delete b.geminiKey; }
		clearAiPause();
	}
	if (g === 'microsoft' && typeof b.clientSecret === 'string') { if (b.clientSecret) b.clientSecretEnc = sealSecret(b.clientSecret.trim()); delete b.clientSecret; }
	if (g === 'general') for (const k of ['timezone', 'importTimezone']) if (b[k]) { try { new Intl.DateTimeFormat('en', { timeZone: b[k] }); } catch { throw new HttpError(400, `"${b[k]}" is not a time zone name (for example America/Toronto, UTC, Asia/Kolkata)`); } }
	if (g === 'sync' && b.lookbackDays !== undefined) b.lookbackDays = Math.max(1, Math.min(MAX_EMAIL_DAYS, Number(b.lookbackDays)));
	if (g === 'retention' && b.keepDays !== undefined) b.keepDays = Math.max(1, Math.min(MAX_EMAIL_DAYS, Number(b.keepDays) || MAX_EMAIL_DAYS));
	if (g === 'ai' && b.readBackDays !== undefined) b.readBackDays = Math.max(0, Math.min(MAX_EMAIL_DAYS, Number(b.readBackDays)));
	for (const k of Object.keys(b)) if (k.endsWith('Enc') && !b[k]) delete b[k];
	await saveSettings(g, b, user.email);
	await audit(user.email, 'settings', `${g}: ${Object.keys(b).join(', ')}`);
	return { settings: publicSettings(await getSettings(true)) };
});
admin('POST', '/api/settings/ai/test', async ({ body }) => { const b = await body(); return testAi(b.provider || undefined); });
admin('POST', '/api/settings/ai/models', async ({ body }) => {
	const b = await body();
	return { models: await listModels(b.provider, b.key || undefined) };
});

// ── Mailboxes ───────────────────────────────────────────────────────────────
route('GET', '/api/mailboxes', async () => ({
	configured: await microsoftConfigured(),
	mailboxes: await q<any>(`select mb.id, mb.address, mb.display_name, mb.enabled, mb.folders, mb.last_sync_at, mb.last_error,
		(select count(*)::int from messages m where m.mailbox_id=mb.id) messages, (select min(sent_at) from messages m where m.mailbox_id=mb.id) oldest,
		(select max(sent_at) from messages m where m.mailbox_id=mb.id) newest from mailboxes mb order by id`),
}));
admin('POST', '/api/mailboxes', async ({ body, user }) => {
	const b = await body();
	const a = String(b.address || '').trim().toLowerCase();
	if (!/^[^@\s]+@[^@\s]+$/.test(a)) throw new HttpError(400, 'Enter a mailbox address');
	await q('insert into mailboxes (address, display_name) values ($1,$2) on conflict (address) do update set enabled=true', [a, b.display_name || '']);
	await audit(user.email, 'mailbox_add', a);
	return { ok: true };
});
admin('PATCH', '/api/mailboxes/:id', async ({ params, body }) => {
	const b = await body();
	await q('update mailboxes set enabled=coalesce($2,enabled), folders=coalesce($3,folders), display_name=coalesce($4,display_name) where id=$1', [params.id, b.enabled ?? null, b.folders ?? null, b.display_name ?? null]);
	return { ok: true };
});
admin('DELETE', '/api/mailboxes/:id', async ({ params, user }) => {
	await q('update mailboxes set enabled=false where id=$1', [params.id]);
	await audit(user.email, 'mailbox_disable', params.id);
	return { ok: true };
});
admin('POST', '/api/mailboxes/:id/test', async ({ params }) => {
	const mb = await one<any>('select address from mailboxes where id=$1', [params.id]);
	return testMailbox(mb.address);
});
admin('POST', '/api/mailboxes/:id/reread', async ({ params, user }) => {
	await q("update mailboxes set sync_state='{}' where id=$1", [params.id]);
	await audit(user.email, 'mailbox_reread', params.id);
	return { ok: true };
});

// ── Data: import, delete, re-analyse, status ─────────────────────────────────
let importJob: any = null;
admin('POST', '/api/data/import', async ({ req, url, user }) => {
	if (importJob?.running) throw new HttpError(409, 'An import is already running');
	const name = url.searchParams.get('name') || 'upload.csv';
	const buf = Buffer.from(await req.arrayBuffer());
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-import-'));
	const files: string[] = [];
	if (/\.zip$/i.test(name)) {
		const entries = unzipSync(new Uint8Array(buf));
		for (const [n, data] of Object.entries(entries)) if (/\.csv$/i.test(n) && !n.startsWith('__MACOSX')) { const f = path.join(dir, path.basename(n)); fs.writeFileSync(f, data); files.push(f); }
	} else { const f = path.join(dir, 'upload.csv'); fs.writeFileSync(f, buf); files.push(f); }
	if (!files.length) throw new HttpError(400, 'No CSV file found');
	const sinceDays = Number(url.searchParams.get('sinceDays') || 0) || undefined;
	const timezone = url.searchParams.get('tz') || undefined;
	importJob = { running: true, name, files: files.length, progress: null, result: null, error: null, startedAt: new Date().toISOString() };
	await audit(user.email, 'import_start', name);
	(async () => {
		try {
			const results = [];
			for (const f of files) results.push(await importCsv(f, (p) => (importJob.progress = { ...p, file: path.basename(f) }), { sinceDays, timezone }));
			importJob.result = results;
		} catch (e: any) { importJob.error = e.message; }
		importJob.running = false;
		fs.rmSync(dir, { recursive: true, force: true });
		evaluateAlerts().catch(() => {});
	})();
	return importJob;
});
route('GET', '/api/data/import', async () => importJob || {});

route('GET', '/api/data/status', async () => {
	const counts = await one<any>(`select (select count(*)::int from messages) messages, (select count(*)::int from messages where is_system) reports, (select count(*)::int from threads) conversations,
		(select count(*)::int from threads where needs_analysis) waiting, (select count(*)::int from report_rows) lines, (select count(*)::int from report_families) families,
		(select count(*)::int from report_families where source in ('auto','auto-failed')) new_families, (select min(sent_at) from messages) oldest, (select max(sent_at) from messages) newest,
		(select pg_size_pretty(pg_database_size(current_database()))) db_size,
		(select count(*)::int from messages where purged_at is not null) purged,
		(select count(*)::int from messages where ai_status='pending') ai_pending, (select count(*)::int from messages where ai_status='done') ai_done,
		(select count(*)::int from messages where ai_status='cached') ai_cached, (select count(*)::int from messages where ai_status='skipped') ai_skipped,
		(select count(*)::int from messages where ai_status='failed') ai_failed,
		(select count(*)::int from messages where is_system and sent_at > (select max(sent_at) from messages) - interval '1 day') reports_last_day`);
	const usage = await q<any>(`select date(at)::text as day, provider, model, purpose, count(*)::int calls, sum(input_tokens)::int input_tokens, sum(output_tokens)::int output_tokens
		from ai_usage where at > now() - interval '30 days' group by 1,2,3,4 order by 1 desc`);
	return { counts, usage, worker: workerState, ai: aiStatus() };
});
admin('POST', '/api/data/run', async () => runTick(3 * 60_000));
admin('POST', '/api/data/read-reports', async ({ body, user }) => {
	const b = await body();
	if (b.retryFailed) await q("update messages set ai_status='pending' where ai_status='failed' and purged_at is null");
	if (b.since && /^\d{4}-\d\d-\d\d$/.test(b.since)) await q("update messages set ai_status='pending' where family_key is not null and purged_at is null and ai_status='skipped' and sent_at >= $1::date", [b.since]);
	await audit(user.email, 'read_reports', JSON.stringify(b));
	return readPendingReports(2 * 60_000);
});
admin('POST', '/api/data/purge', async ({ user }) => { const n = await purgeOldEmails(); await audit(user.email, 'purge', String(n)); return { purged: n }; });
admin('POST', '/api/data/delete', async ({ body, user }) => {
	const b = await body();
	// keepAnalysis (default): the email content goes, the report lines and conversation analysis stay (as after 90 days)
	const keep = b.keepAnalysis !== false;
	let where = '';
	const params: any[] = [];
	if (b.scope === 'all') where = 'true';
	else if (b.scope === 'before' && /^\d{4}-\d\d-\d\d$/.test(b.before)) { where = 'sent_at < $1::date'; params.push(b.before); }
	else if (b.scope === 'mailbox' && b.mailboxId) { where = 'mailbox_id = $1'; params.push(b.mailboxId); }
	else if (b.scope === 'family' && b.family) { where = 'family_key = $1'; params.push(b.family); }
	else throw new HttpError(400, 'Choose what to delete');
	let n = 0;
	if (keep) {
		n = (await q(`update messages set body_text='', to_addrs='', cc_addrs='', attachment_names='', subject = case when is_system then subject else '' end,
			from_name = case when is_system then from_name else '' end, purged_at=now(), ai_status = case when ai_status='pending' then 'skipped' else ai_status end
			where purged_at is null and ${where} returning 1`, params)).length;
	} else {
		await q(`delete from report_rows where message_id in (select id from messages where ${where})`, params);
		n = (await q(`delete from messages where ${where} returning 1`, params)).length;
		await q('delete from threads t where not exists (select 1 from messages m where m.thread_id=t.id)');
		if (b.scope === 'all') {
			await q('delete from report_rows'); await q('delete from alerts'); await q('delete from digests'); await q('delete from ai_checks');
			await q('delete from mail_events'); await q('delete from recipient_daily'); await q('delete from health_reports');
			await q('update report_families set schedule=null');
			await q("update mailboxes set sync_state='{}'");
		}
	}
	await audit(user.email, keep ? 'delete_email_content' : 'delete_emails_and_analysis', `${b.scope} ${b.before || b.mailboxId || b.family || ''}: ${n}`);
	return { deleted: n, keptAnalysis: keep };
});
admin('POST', '/api/data/reanalyse', async ({ body, user }) => {
	const b = await body();
	const n = (await q(`update threads set needs_analysis=true where ($1::text is null or date(last_at) >= $1::date) returning 1`, [b.since || null])).length;
	await audit(user.email, 'reanalyse', `${n} conversations`);
	return { queued: n };
});

// ── Users and audit ─────────────────────────────────────────────────────────
admin('GET', '/api/users', async () => q<any>('select id, email, name, role, created_at, last_login_at from users order by email'));
admin('POST', '/api/users', async ({ body, user }) => {
	const b = await body();
	await q('insert into users (email, name, password_hash, role) values ($1,$2,$3,$4)', [String(b.email).trim().toLowerCase(), b.name || '', await hashPassword(b.password), b.role === 'admin' ? 'admin' : 'viewer']);
	await audit(user.email, 'user_add', b.email);
	return { ok: true };
});
admin('PATCH', '/api/users/:id', async ({ params, body, user }) => {
	const b = await body();
	if (b.password) await q('update users set password_hash=$2 where id=$1', [params.id, await hashPassword(b.password)]);
	if (b.role) await q('update users set role=$2 where id=$1', [params.id, b.role === 'admin' ? 'admin' : 'viewer']);
	if (b.name !== undefined) await q('update users set name=$2 where id=$1', [params.id, b.name]);
	await audit(user.email, 'user_edit', params.id);
	return { ok: true };
});
admin('DELETE', '/api/users/:id', async ({ params, user }) => {
	if (Number(params.id) === user.id) throw new HttpError(400, 'You cannot delete yourself');
	await q('delete from users where id=$1', [params.id]);
	await audit(user.email, 'user_delete', params.id);
	return { ok: true };
});
admin('GET', '/api/audit', async () => q<any>('select * from audit_log order by at desc limit 300'));

// ── Dispatcher ──────────────────────────────────────────────────────────────
const attempts = new Map<string, { n: number; at: number }>();

export async function handle(req: Request): Promise<Response> {
	const url = new URL(req.url);
	try {
		if (url.pathname === '/api/health') return json({ ok: true });
		if (url.pathname === '/api/auth/login' && req.method === 'POST') {
			const ip = req.headers.get('x-forwarded-for') || 'local';
			const a = attempts.get(ip) || { n: 0, at: Date.now() };
			if (Date.now() - a.at > 15 * 60_000) { a.n = 0; a.at = Date.now(); }
			if (a.n >= 10) return bad('Too many attempts. Try again in 15 minutes.', 429);
			const b: any = await req.json().catch(() => ({}));
			const r = await login(String(b.email || ''), String(b.password || ''));
			if (!r) { a.n++; attempts.set(ip, a); return bad('Wrong email or password', 401); }
			await audit(r.user.email, 'login');
			return json({ user: r.user }, 200, { 'set-cookie': r.cookie });
		}
		if (url.pathname === '/api/auth/logout') return json({ ok: true }, 200, { 'set-cookie': logoutCookie() });
		const user = await currentUser(req);
		if (!user) return bad('Please sign in', 401);
		if (url.pathname === '/api/auth/me') return json({ user, org: (await getSettings()).general.orgName });
		for (const r of routes) {
			if (r.method !== req.method) continue;
			const m = url.pathname.match(r.re);
			if (!m) continue;
			if (r.admin && user.role !== 'admin') return bad('Administrators only', 403);
			const params: Record<string, string> = {};
			r.keys.forEach((k, i) => (params[k] = m[i + 1]));
			const out = await r.h({ req, url, user, params, body: () => req.json().catch(() => ({})) });
			return out instanceof Response ? out : json(out);
		}
		return bad('Not found', 404);
	} catch (e: any) {
		if (e instanceof HttpError) return bad(e.message, e.status);
		console.error('[api]', url.pathname, e);
		return bad(e.message || 'Internal error', 500);
	}
}

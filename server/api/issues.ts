/**
 * Current Issues, Historical Issues, Needs review and Working Well.
 * Section is derived, never stored: Current = originating email day within the window (D / D-1) and not a
 * backfill; Historical = everything else. Status never moves an issue between sections.
 */
import { q, one } from '../db';
import { getSettings, LEVELS } from '../settings';
import { currentWindow, now, age } from '../time';
import { scope, canSeeDepartment, canAct, ALL_DEPTS } from '../rbac';
import { audit } from '../audit';
import { addEvent } from '../pipeline/run';
import { moveAged } from '../jobs';
import { runState } from '../pipeline/run';
import { route, json, page, csv, csvResponse, HttpError, type Ctx } from './router';
import type { User } from '../auth';

const OPEN = ['open', 'acknowledged', 'in_progress'];
const LEVEL_ORDER = `case i.criticality when 'Critical' then 1 when 'High' then 2 when 'Medium' then 3 else 4 end`;

async function window() {
	const s = await getSettings();
	return currentWindow(s.general.timezone, s.analysis.windowDays);
}

/** Builds the WHERE clause for issue lists from query parameters, always within the user's departments. */
export async function issueFilter(user: User, url: URL, section: 'current' | 'historical', opts: { ignoreDept?: boolean } = {}) {
	const w = await window();
	const p = url.searchParams;
	const params: unknown[] = [];
	const where: string[] = ['i.merged_into is null'];
	const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace(/\?/g, `$${params.length}`)); };
	where.push(scope(user, 'i.department_id', params));
	if (section === 'current') { add('i.email_day >= ?::date', w.firstDay); where.push('not i.backfill'); }
	else { add('(i.email_day < ?::date or i.backfill)', w.firstDay); }
	add('i.verification = ?', p.get('verification') === 'needs_review' ? 'needs_review' : 'verified');
	if (p.get('verification') === 'needs_review') where.push("i.status = 'open'");
	const statuses = (p.get('status') || '').split(',').filter(Boolean);
	if (statuses.length) add('i.status = any(?)', statuses);
	else if (section === 'current' && p.get('verification') !== 'needs_review' && p.get('showResolved') !== '1') add('i.status = any(?)', OPEN);
	if (!opts.ignoreDept && p.get('department')) {
		if (p.get('department') === 'unassigned') where.push('i.department_id is null');
		else add('i.department_id = ?', Number(p.get('department')));
	}
	const levels = (p.get('criticality') || '').split(',').filter((x) => LEVELS.includes(x as any));
	if (levels.length) add('i.criticality = any(?)', levels);
	if (p.get('category')) add('(i.category_id = ? or i.sub_category_id = ?)', Number(p.get('category')));
	if (p.get('mailbox')) add('exists (select 1 from issue_emails ie join email_mailbox_links l on l.email_id=ie.email_id where ie.issue_id=i.id and l.mailbox_id=?)', Number(p.get('mailbox')));
	if (p.get('customer')) {
		const c = p.get('customer')!;
		if (/^\d+$/.test(c)) add('i.customer_id = ?', Number(c));
		else add('(cu.name ilike ? or i.customer_raw ilike ?)', `%${c}%`);
	}
	if (p.get('vehicle')) add("exists (select 1 from jsonb_array_elements(i.vehicles) v where v->>'reg' ilike ?)", `%${p.get('vehicle')!.replace(/[^A-Za-z0-9]/g, '')}%`);
	if (p.get('owner') === 'none') where.push('i.owner_user_id is null');
	else if (p.get('owner') === 'me') add('i.owner_user_id = ?', user.id);
	else if (p.get('owner')) add('i.owner_user_id = ?', Number(p.get('owner')));
	if (p.get('day') === 'D') add('i.email_day = ?::date', w.today);
	if (p.get('day') === 'D-1' && w.days.length === 2) add('i.email_day = ?::date', w.firstDay);
	if (p.get('from')) add('i.email_day >= ?::date', p.get('from'));
	if (p.get('to')) add('i.email_day <= ?::date', p.get('to'));
	if (p.get('unverifiedEntities') === '1') where.push('i.needs_entity_confirmation');
	if (p.get('q')) add('(i.title ilike ? or i.summary ilike ? or i.evidence_quote ilike ? or i.action_required ilike ? or cu.name ilike ? or i.customer_raw ilike ?)', `%${p.get('q')}%`);
	return { where: where.join(' and '), params, window: w };
}

const SELECT = `i.id, i.title, i.summary, i.criticality, i.base_criticality, i.status, i.email_day::text, i.first_email_at, i.last_activity_at, i.followup_count,
	i.department_id, coalesce(d.name, 'Unassigned') department, i.category_id, c.name category, sc.name sub_category,
	i.customer_id, coalesce(cu.name, i.customer_raw) customer, i.customer_verified, i.vehicles, i.party_id, coalesce(pa.name, i.party_raw) party, i.party_type, i.party_verified,
	i.needs_entity_confirmation, i.verification, i.confidence, i.owner_user_id, ou.name owner, ou.email owner_email, i.recurring_of, jsonb_array_length(i.escalations) escalation_count,
	i.backfill, i.moved_to_historical_at, i.false_positive,
	(select m.address from issue_emails ie join email_mailbox_links l on l.email_id=ie.email_id join mailboxes m on m.id=l.mailbox_id where ie.issue_id=i.id order by ie.added_at, m.id limit 1) mailbox`;
const FROM = `from issues i left join departments d on d.id=i.department_id left join categories c on c.id=i.category_id left join categories sc on sc.id=i.sub_category_id
	left join customers cu on cu.id=i.customer_id left join parties pa on pa.id=i.party_id left join users ou on ou.id=i.owner_user_id`;

const SORTS: Record<string, string> = { criticality: LEVEL_ORDER, age: 'i.first_email_at', date: 'i.email_day', customer: 'lower(coalesce(cu.name, i.customer_raw, chr(255)))', department: 'lower(coalesce(d.name, chr(255)))', category: 'lower(c.name)', status: "array_position(array['open','acknowledged','in_progress','resolved','dismissed'], i.status)", title: 'lower(i.title)' };

async function list(c: Ctx, section: 'current' | 'historical') {
	if (section === 'current') await moveAged();
	const f = await issueFilter(c.user, c.url, section);
	const pg = page(c.url);
	const sortKey = c.url.searchParams.get('sort') || '';
	const dir = c.url.searchParams.get('dir') === 'asc' ? 'asc' : c.url.searchParams.get('dir') === 'desc' ? 'desc' : '';
	let order = section === 'current' ? `${LEVEL_ORDER}, i.first_email_at asc` : 'i.email_day desc, ' + LEVEL_ORDER;
	if (SORTS[sortKey]) { const d = dir || (sortKey === 'age' || sortKey === 'date' ? 'desc' : 'asc'); order = `${SORTS[sortKey]} ${d}, i.first_email_at desc`; }
	const total = (await one<{ n: number }>(`select count(*)::int n ${FROM} where ${f.where}`, f.params))!.n;
	const items = await q<any>(`select ${SELECT} ${FROM} where ${f.where} order by ${order}, i.id limit ${pg.pageSize} offset ${pg.offset}`, f.params);
	const t = now();
	return { items: items.map((x) => ({ ...x, age: age(x.first_email_at, t) })), total, page: pg.page, pageSize: pg.pageSize, window: f.window };
}

route('GET', '/api/issues/current', { summary: 'Current issues (D / D-1), sorted Critical → Low then oldest first', tag: 'Issues', query: ['department', 'criticality', 'category', 'mailbox', 'status', 'showResolved', 'customer', 'vehicle', 'owner', 'day', 'q', 'verification', 'sort', 'dir', 'page', 'pageSize'] }, (c) => list(c, 'current'));
route('GET', '/api/issues/historical', { summary: 'Historical issues (outside the window)', tag: 'Issues', query: ['from', 'to', 'department', 'criticality', 'category', 'mailbox', 'status', 'customer', 'vehicle', 'owner', 'q', 'sort', 'dir', 'page', 'pageSize'] }, (c) => list(c, 'historical'));

route('GET', '/api/issues/current/summary', { summary: 'Tiles and the per-department breakdown for Current Issues', tag: 'Issues', query: ['criticality', 'category', 'mailbox', 'status', 'showResolved', 'customer', 'vehicle', 'owner', 'day', 'q'] }, async (c) => {
	await moveAged();
	const s = await getSettings();
	// tiles count the whole current window (within the user's departments)
	const base = new URL(c.url);
	for (const k of [...base.searchParams.keys()]) base.searchParams.delete(k);
	const all = await issueFilter(c.user, base, 'current');
	const tiles = await one<any>(`select count(*) filter (where i.criticality='Critical')::int critical, count(*) filter (where i.criticality='High')::int high,
		count(*)::int total, count(*) filter (where i.department_id is null)::int unassigned ${FROM} where ${all.where}`, all.params);
	const rv = new URL(base);
	rv.searchParams.set('verification', 'needs_review');
	const r = await issueFilter(c.user, rv, 'current');
	const review = (await one<{ n: number }>(`select count(*)::int n ${FROM} where ${r.where}`, r.params))!.n;
	// the department strip uses the same filters as the list, apart from department, so the totals match
	const f = await issueFilter(c.user, c.url, 'current', { ignoreDept: true });
	const byDept = await q<any>(`select coalesce(i.department_id, 0) id, coalesce(d.name, 'Unassigned') name,
		count(*) filter (where i.criticality='Critical')::int "Critical", count(*) filter (where i.criticality='High')::int "High",
		count(*) filter (where i.criticality='Medium')::int "Medium", count(*) filter (where i.criticality='Low')::int "Low", count(*)::int total
		${FROM} where ${f.where} group by 1,2 order by total desc`, f.params);
	const last = await one<any>("select id, finished_at, status, stats from runs where finished_at is not null order by id desc limit 1");
	const health = await q<any>('select address, paused, enabled, last_success_at, last_error from mailboxes order by id');
	return { tiles: { ...tiles, needsReview: review }, byDepartment: byDept, window: all.window, lastRun: last, running: runState.active.size > 0, mailboxes: health, intervalMinutes: s.analysis.intervalMinutes };
});

route('GET', '/api/issues/export', { summary: 'Export issues as CSV (opens in Excel), within the user\'s departments', tag: 'Issues', query: ['section', '…same filters as the lists'] }, async (c) => {
	const s = await getSettings();
	if (!s.permissions.exportRoles.includes(c.user.role)) throw new HttpError(403, 'Your role cannot export');
	const section = c.url.searchParams.get('section') === 'current' ? 'current' : 'historical';
	const f = await issueFilter(c.user, c.url, section);
	const rows = await q<any>(`select ${SELECT}, i.action_required, i.evidence_quote, i.criticality_reason ${FROM} where ${f.where} order by i.email_day desc, ${LEVEL_ORDER} limit 50000`, f.params);
	for (const r of rows) r.vehicles = (r.vehicles || []).map((v: any) => v.reg + (v.verified ? '' : ' (unverified)')).join(' ');
	await audit(c.user.email, 'issues.export', { entity: 'issues', after: { section, rows: rows.length, filters: Object.fromEntries(c.url.searchParams) }, ip: c.ip });
	return csvResponse(`wheelking-issues-${section}-${now().toISOString().slice(0, 10)}.csv`, csv(rows, [
		{ key: 'id', label: 'Issue' }, { key: 'email_day', label: 'Email day' }, { key: 'criticality', label: 'Criticality' }, { key: 'title', label: 'Title' }, { key: 'department', label: 'Department' },
		{ key: 'category', label: 'Category' }, { key: 'customer', label: 'Customer' }, { key: 'vehicles', label: 'Vehicles' }, { key: 'party', label: 'Responsible party' }, { key: 'status', label: 'Status' },
		{ key: 'owner', label: 'Owner' }, { key: 'mailbox', label: 'Mailbox' }, { key: 'summary', label: 'Summary' }, { key: 'action_required', label: 'Action required' }, { key: 'evidence_quote', label: 'Evidence' }, { key: 'criticality_reason', label: 'Why' },
	]));
});

async function loadIssue(user: User, id: number) {
	const i = await one<any>(`select ${SELECT}, i.summary, i.criticality_reason, i.escalations, i.action_required, i.deadline::text, i.evidence_quote, i.department_source, i.merged_into, i.conversation_id, i.party_raw, i.customer_raw ${FROM} where i.id=$1`, [id]);
	if (!i || !canSeeDepartment(user, i.department_id)) throw new HttpError(404, 'Issue not found');
	return i;
}

route('GET', '/api/issues/:id', { summary: 'Issue detail: evidence, emails, related issues, timeline', tag: 'Issues' }, async (c) => {
	const i = await loadIssue(c.user, Number(c.params.id));
	const w = await window();
	const emails = await q<any>(`select p.id, p.subject, p.sender, p.sender_name, p.received_at, ie.role, ie.evidence_quote,
		coalesce((select l.web_link from email_mailbox_links l where l.email_id=p.id and l.web_link is not null limit 1), p.web_link) web_link,
		(select array_agg(m.address order by m.address) from email_mailbox_links l join mailboxes m on m.id=l.mailbox_id where l.email_id=p.id) mailboxes
		from issue_emails ie join processed_emails p on p.id=ie.email_id where ie.issue_id=$1 order by p.received_at`, [i.id]);
	const params: unknown[] = [i.id, i.customer_id, i.party_id, JSON.stringify((i.vehicles || []).filter((v: any) => v.vehicle_id).map((v: any) => ({ vehicle_id: v.vehicle_id })))];
	const sc = scope(c.user, 'i.department_id', params);
	const related = await q<any>(`select i.id, i.title, i.criticality, i.status, i.email_day::text, coalesce(d.name,'Unassigned') department,
		case when i.customer_id = $2 then 'same customer' when i.party_id = $3 then 'same responsible party' else 'same vehicle' end relation
		from issues i left join departments d on d.id=i.department_id where i.id <> $1 and i.merged_into is null and i.verification='verified' and ${sc}
		and ((i.customer_id is not null and i.customer_id = $2) or (i.party_id is not null and i.party_id = $3) or ($4::jsonb <> '[]'::jsonb and exists (select 1 from jsonb_array_elements($4::jsonb) x where i.vehicles @> jsonb_build_array(x))))
		order by i.email_day desc limit 15`, params);
	const links = await q<any>(`select l.kind, l.linked_issue_id id, j.title, j.email_day::text, j.status from issue_links l join issues j on j.id=l.linked_issue_id where l.issue_id=$1
		union all select l.kind || '_by', l.issue_id, j.title, j.email_day::text, j.status from issue_links l join issues j on j.id=l.issue_id where l.linked_issue_id=$1`, [i.id]);
	const events = await q<any>('select at, actor, type, before, after, reason from issue_events where issue_id=$1 order by at, id', [i.id]);
	if (i.criticality === 'Critical') await audit(c.user.email, 'issue.view_critical', { entity: 'issue', entityId: i.id, ip: c.ip });
	return { ...i, section: i.email_day >= w.firstDay && !i.backfill ? 'current' : 'historical', emails, related, links, events, age: age(i.first_email_at) };
});

const STATUSES = ['open', 'acknowledged', 'in_progress', 'resolved', 'dismissed'];

route('PATCH', '/api/issues/:id', { summary: 'Change status, owner, criticality, department, category or entities; add a note; mark false positive', tag: 'Issues', access: 'act' }, async (c) => {
	const i = await loadIssue(c.user, Number(c.params.id));
	const b = await c.body();
	const reason = String(b.reason || '').trim();
	const changes: string[] = [];
	const correction = async (kind: string, before: unknown, after: unknown) => {
		await q('insert into corrections (issue_id, kind, before, after, note, created_by) values ($1,$2,$3,$4,$5,$6)', [i.id, kind, JSON.stringify(before), JSON.stringify(after), reason, c.user.email]);
	};
	const log = async (field: string, before: unknown, after: unknown, needReason = false) => {
		if (needReason && !reason) throw new HttpError(400, `A reason is required to change the ${field}`);
		await addEvent(null, i.id, c.user.email, field, { [field]: before }, { [field]: after }, reason);
		await audit(c.user.email, `issue.${field}`, { entity: 'issue', entityId: i.id, before, after, reason, ip: c.ip });
		changes.push(field);
	};
	if (b.status && b.status !== i.status) {
		if (!STATUSES.includes(b.status)) throw new HttpError(400, 'Unknown status');
		await q(`update issues set status=$2, resolved_at=case when $2='resolved' then now() else resolved_at end, updated_at=now() where id=$1`, [i.id, b.status]);
		await log('status', i.status, b.status);
	}
	if ('owner_user_id' in b && (b.owner_user_id || null) !== i.owner_user_id) {
		const owner = b.owner_user_id ? await one<any>('select id, email from users where id=$1 and active', [b.owner_user_id]) : null;
		if (b.owner_user_id && !owner) throw new HttpError(400, 'Unknown user');
		await q('update issues set owner_user_id=$2, updated_at=now() where id=$1', [i.id, owner?.id || null]);
		if (i.status === 'open' && owner) await q("update issues set status='acknowledged' where id=$1 and status='open'", [i.id]);
		await log('owner', i.owner_email, owner?.email || null);
	}
	if (b.criticality && b.criticality !== i.criticality) {
		if (!LEVELS.includes(b.criticality)) throw new HttpError(400, 'Unknown criticality');
		await log('criticality', i.criticality, b.criticality, true);
		await q('update issues set criticality=$2, base_criticality=$2, updated_at=now() where id=$1', [i.id, b.criticality]);
		await correction('wrong_criticality', { criticality: i.criticality }, { criticality: b.criticality });
	}
	if ('department_id' in b && (b.department_id || null) !== i.department_id) {
		if (!canSeeDepartment(c.user, b.department_id || null) && !ALL_DEPTS(c.user)) throw new HttpError(403, 'You can only move issues to your departments');
		await log('department', i.department, b.department_id ? (await one<any>('select name from departments where id=$1', [b.department_id]))?.name : 'Unassigned', true);
		await q("update issues set department_id=$2, department_source='manual', updated_at=now() where id=$1", [i.id, b.department_id || null]);
		await correction('wrong_department', { department: i.department }, { department_id: b.department_id || null });
	}
	if (b.category_id && b.category_id !== i.category_id) {
		await log('category', i.category, (await one<any>('select name from categories where id=$1', [b.category_id]))?.name, true);
		await q('update issues set category_id=$2, sub_category_id=null, updated_at=now() where id=$1', [i.id, b.category_id]);
		await correction('wrong_category', { category: i.category }, { category_id: b.category_id });
	}
	if ('customer_id' in b || 'party_id' in b || 'vehicles' in b) {
		const before = { customer: i.customer, party: i.party, vehicles: i.vehicles };
		if ('customer_id' in b) await q('update issues set customer_id=$2, customer_verified=$2 is not null where id=$1', [i.id, b.customer_id || null]);
		if ('party_id' in b) await q('update issues set party_id=$2, party_verified=$2 is not null where id=$1', [i.id, b.party_id || null]);
		if (Array.isArray(b.vehicles)) {
			const vs = [];
			for (const reg of b.vehicles) { const v = await one<any>("select id, registration from vehicles where registration=$1 and status='approved'", [String(reg).toUpperCase().replace(/[^A-Z0-9]/g, '')]); if (v) vs.push({ reg: v.registration, vehicle_id: v.id, verified: true }); }
			await q('update issues set vehicles=$2 where id=$1', [i.id, JSON.stringify(vs)]);
		}
		await q(`update issues set needs_entity_confirmation = (customer_raw is not null and not customer_verified) or (party_raw is not null and not party_verified) or exists (select 1 from jsonb_array_elements(vehicles) v where not (v->>'verified')::boolean), updated_at=now() where id=$1`, [i.id]);
		await log('entities', before, { customer_id: b.customer_id, party_id: b.party_id, vehicles: b.vehicles }, true);
		await correction('wrong_entity', before, { customer_id: b.customer_id, party_id: b.party_id, vehicles: b.vehicles });
	}
	if (b.false_positive === true && !i.false_positive) {
		await q("update issues set false_positive=true, status='dismissed', updated_at=now() where id=$1", [i.id]);
		await log('false_positive', false, true);
		await correction('false_positive', { title: i.title, category: i.category, criticality: i.criticality, evidence: i.evidence_quote }, { false_positive: true });
	}
	if (b.note && String(b.note).trim()) {
		await addEvent(null, i.id, c.user.email, 'note', null, { note: String(b.note).slice(0, 4000) });
		await audit(c.user.email, 'issue.note', { entity: 'issue', entityId: i.id, ip: c.ip });
		changes.push('note');
	}
	return { ok: true, changes };
});

route('POST', '/api/issues/:id/merge', { summary: 'Merge this issue into another (duplicate)', tag: 'Issues', access: 'act' }, async (c) => {
	const i = await loadIssue(c.user, Number(c.params.id));
	const b = await c.body();
	const into = await loadIssue(c.user, Number(b.into));
	if (into.id === i.id || into.merged_into) throw new HttpError(400, 'Choose another open issue');
	await q('update issues set merged_into=$2, status=\'dismissed\', updated_at=now() where id=$1', [i.id, into.id]);
	await q("insert into issue_emails (issue_id, email_id, role, evidence_quote) select $2, email_id, 'merged', evidence_quote from issue_emails where issue_id=$1 on conflict do nothing", [i.id, into.id]);
	await q("update issues set last_activity_at=greatest(last_activity_at, $2), followup_count=followup_count+1 where id=$1", [into.id, i.last_activity_at]);
	await q("insert into issue_links (issue_id, linked_issue_id, kind) values ($1,$2,'merged') on conflict do nothing", [into.id, i.id]);
	await addEvent(null, i.id, c.user.email, 'merged', null, { into: into.id }, String(b.reason || ''));
	await addEvent(null, into.id, c.user.email, 'merged_in', null, { from: i.id }, String(b.reason || ''));
	await q("insert into corrections (issue_id, kind, before, after, note, created_by) values ($1,'duplicate_merge',$2,$3,$4,$5)", [i.id, JSON.stringify({ id: i.id, title: i.title }), JSON.stringify({ into: into.id, title: into.title }), String(b.reason || ''), c.user.email]);
	await audit(c.user.email, 'issue.merge', { entity: 'issue', entityId: i.id, after: { into: into.id }, ip: c.ip });
	return { ok: true };
});

route('POST', '/api/issues/:id/review', { summary: 'Needs-review queue: approve (show it) or reject (false positive)', tag: 'Issues', access: 'act' }, async (c) => {
	const i = await loadIssue(c.user, Number(c.params.id));
	if (i.verification !== 'needs_review') throw new HttpError(400, 'This issue is not waiting for review');
	const b = await c.body();
	if (b.approve) {
		await q("update issues set verification='verified', updated_at=now() where id=$1", [i.id]);
		await addEvent(null, i.id, c.user.email, 'review', { verification: 'needs_review' }, { verification: 'verified' }, String(b.reason || ''));
		await q("insert into corrections (issue_id, kind, before, after, note, created_by) values ($1,'review_approved',$2,$3,$4,$5)", [i.id, JSON.stringify({ verification: 'needs_review' }), JSON.stringify({ verification: 'verified' }), String(b.reason || ''), c.user.email]);
	} else {
		await q("update issues set false_positive=true, status='dismissed', updated_at=now() where id=$1", [i.id]);
		await addEvent(null, i.id, c.user.email, 'review', { verification: 'needs_review' }, { false_positive: true }, String(b.reason || ''));
		await q("insert into corrections (issue_id, kind, before, after, note, created_by) values ($1,'review_rejected',$2,$3,$4,$5)", [i.id, JSON.stringify({ title: i.title, evidence: i.evidence_quote }), JSON.stringify({ false_positive: true }), String(b.reason || ''), c.user.email]);
	}
	await audit(c.user.email, b.approve ? 'issue.review_approve' : 'issue.review_reject', { entity: 'issue', entityId: i.id, reason: String(b.reason || ''), ip: c.ip });
	return { ok: true };
});

// ── Working Well ────────────────────────────────────────────────────────────
async function workingFilter(user: User, url: URL) {
	const w = await window();
	const p = url.searchParams;
	const params: unknown[] = [w.firstDay];
	const where = ['w.email_day >= $1::date', 'not w.backfill'];
	where.push(scope(user, 'w.department_id', params));
	const add = (sql: string, v: unknown) => { params.push(v); where.push(sql.replace(/\?/g, `$${params.length}`)); };
	add('w.verification = ?', p.get('verification') === 'needs_review' ? 'needs_review' : 'verified');
	if (p.get('department')) { if (p.get('department') === 'unassigned') where.push('w.department_id is null'); else add('w.department_id = ?', Number(p.get('department'))); }
	if (p.get('type')) add('w.type = ?', p.get('type'));
	if (p.get('mailbox')) add('exists (select 1 from email_mailbox_links l where l.email_id=w.email_id and l.mailbox_id=?)', Number(p.get('mailbox')));
	if (p.get('customer')) add('(cu.name ilike ? or w.customer_raw ilike ?)', `%${p.get('customer')}%`);
	if (p.get('vehicle')) add("exists (select 1 from jsonb_array_elements(w.vehicles) v where v->>'reg' ilike ?)", `%${p.get('vehicle')}%`);
	if (p.get('day') === 'D') add('w.email_day = ?::date', w.today);
	if (p.get('day') === 'D-1' && w.days.length === 2) add('w.email_day = ?::date', w.firstDay);
	if (p.get('q')) add('(w.summary ilike ? or w.evidence_quote ilike ?)', `%${p.get('q')}%`);
	return { where: where.join(' and '), params, window: w };
}

route('GET', '/api/working', { summary: 'Working Well: explicit positives and clean closures in the D / D-1 window', tag: 'Working well', query: ['department', 'type', 'mailbox', 'customer', 'vehicle', 'day', 'q', 'verification', 'page', 'pageSize'] }, async (c) => {
	const f = await workingFilter(c.user, c.url);
	const pg = page(c.url);
	const from = `from working_signals w left join departments d on d.id=w.department_id left join customers cu on cu.id=w.customer_id left join processed_emails p on p.id=w.email_id`;
	const total = (await one<{ n: number }>(`select count(*)::int n ${from} where ${f.where}`, f.params))!.n;
	const items = await q<any>(`select w.id, w.type, w.summary, w.department_id, coalesce(d.name,'Unassigned') department, coalesce(cu.name, w.customer_raw) customer, w.customer_verified, w.vehicles, w.evidence_quote,
		w.confidence, w.verification, w.email_day::text, p.subject, p.sender, p.received_at,
		coalesce((select l.web_link from email_mailbox_links l where l.email_id=w.email_id and l.web_link is not null limit 1), p.web_link) web_link,
		(select m.address from email_mailbox_links l join mailboxes m on m.id=l.mailbox_id where l.email_id=w.email_id order by m.id limit 1) mailbox
		${from} where ${f.where} order by p.received_at desc nulls last limit ${pg.pageSize} offset ${pg.offset}`, f.params);
	return { items, total, page: pg.page, pageSize: pg.pageSize };
});

route('GET', '/api/working/summary', { summary: 'Working Well tiles and per-department counts', tag: 'Working well' }, async (c) => {
	const base = new URL(c.url);
	for (const k of [...base.searchParams.keys()]) base.searchParams.delete(k);
	const all = await workingFilter(c.user, base);
	const from = `from working_signals w left join customers cu on cu.id=w.customer_id`;
	const tiles = await one<any>(`select count(*) filter (where w.type='positive_feedback')::int positive, count(*) filter (where w.type='sla_met')::int sla_met,
		count(*) filter (where w.type='resolved_confirmed')::int resolved, count(*) filter (where w.type='clean_handling')::int clean ${from} where ${all.where}`, all.params);
	const f = await workingFilter(c.user, c.url);
	const byDept = await q<any>(`select coalesce(w.department_id,0) id, coalesce(d.name,'Unassigned') name, count(*)::int total,
		count(*) filter (where w.type='positive_feedback')::int positive_feedback, count(*) filter (where w.type='sla_met')::int sla_met,
		count(*) filter (where w.type='resolved_confirmed')::int resolved_confirmed, count(*) filter (where w.type='clean_handling')::int clean_handling
		from working_signals w left join departments d on d.id=w.department_id left join customers cu on cu.id=w.customer_id where ${f.where} group by 1,2 order by total desc`, f.params);
	// departments (within scope) with no open Critical or High issue in the window
	const ip: unknown[] = [all.window.firstDay];
	const isc = scope(c.user, 'd.id', ip);
	const clean = await q<any>(`select d.id, d.name from departments d where d.active and ${isc} and not exists (select 1 from issues i where i.department_id=d.id and i.email_day >= $1::date and not i.backfill
		and i.verification='verified' and i.merged_into is null and i.status in ('open','acknowledged','in_progress') and i.criticality in ('Critical','High')) order by d.sort, d.name`, ip);
	return { tiles: { ...tiles, cleanDepartments: clean.length }, cleanDepartments: clean, byDepartment: byDept };
});

route('POST', '/api/working/:id/review', { summary: 'Approve or reject a working-well record waiting for review', tag: 'Working well', access: 'act' }, async (c) => {
	const w = await one<any>('select * from working_signals where id=$1', [c.params.id]);
	if (!w || !canSeeDepartment(c.user, w.department_id)) throw new HttpError(404, 'Not found');
	const b = await c.body();
	if (b.approve) await q("update working_signals set verification='verified' where id=$1", [w.id]);
	else await q('delete from working_signals where id=$1', [w.id]);
	await audit(c.user.email, b.approve ? 'working.review_approve' : 'working.review_reject', { entity: 'working_signal', entityId: w.id, before: { summary: w.summary, evidence: w.evidence_quote }, ip: c.ip });
	return { ok: true };
});

route('GET', '/api/lookups', { summary: 'Departments, categories, mailboxes, users and statuses for filters and forms', tag: 'Issues' }, async (c) => {
	const p: unknown[] = [];
	const sc = scope(c.user, 'id', p);
	return {
		departments: await q<any>(`select id, name from departments where active and ${sc} order by sort, name`, p),
		allDepartments: canAct(c.user) ? await q<any>('select id, name from departments where active order by sort, name') : [],
		categories: await q<any>('select id, name, parent_id from categories where active order by sort, name'),
		mailboxes: await q<any>('select id, address from mailboxes where enabled order by address'),
		users: await q<any>('select id, name, email, role from users where active order by name, email'),
		statuses: STATUSES,
		levels: LEVELS,
		window: await window(),
		canAct: canAct(c.user),
		seesUnassigned: ALL_DEPTS(c.user),
	};
});

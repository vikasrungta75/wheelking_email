import './_env';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { q, one } from '../server/db';
import { setNow } from '../server/time';
import { runAnalysis } from '../server/pipeline/run';
import { moveAged } from '../server/jobs';
import { setTestSender } from '../server/alerts/notify';
import { saveSettings, resetSettingsCache } from '../server/settings';
import { hashPassword, passwordLogin } from '../server/auth';
import { handle } from '../server/api/index';
import { resetDb, closeDb, FakeSource, scriptModel, issue, working, mailbox, approvedCustomer, approvedVehicle } from './helpers';

const BOXES = ['ops@wk-test.example', 'cs@wk-test.example', 'billing@wk-test.example'];
const src = new FakeSource();
const sent: { channel: string; subject: string }[] = [];
let calls: { purpose: string; subject: string }[] = [];
let cookies: Record<string, string> = {};

// 10:00 Toronto time (EST) on 8 Dec 2026: D = 8 Dec, D-1 = 7 Dec
const NOW = new Date('2026-12-08T15:00:00Z');

const DELAY = 'Load stuck at Detroit terminal';
const DELAY_BODY = 'Hello team, our load on truck 4512 has not moved from the Detroit terminal since yesterday. Please send an update.';
const ACCIDENT = 'Accident on the 401';
const ACCIDENT_BODY = 'Unit #4518 was involved in an accident near Windsor at 6 am. Driver is injured and cargo is damaged.';
const THANKS = 'Thank you for the smooth delivery';
const THANKS_BODY = 'Dear team, thank you for delivering all 12 pallets on time today. Great job by the driver.';
const POLITE = 'POD request';
const POLITE_BODY = 'Thank you for your support as always. However, the POD for last week\'s delivery is still pending and our payment cannot be processed without it.';
const HALLU = 'Weekly lane update';
const HALLU_BODY = 'Sharing the weekly lane plan for next week. No changes from last week.';
const UNKNOWN = 'Damaged cartons';
const UNKNOWN_BODY = 'Zenith Polymers here. 14 cartons arrived damaged at our Laredo DC.';
const OLD = 'Old complaint';

before(async () => {
	await resetDb();
	setNow(NOW);
	setTestSender(async (m) => { sent.push({ channel: m.channel, subject: m.subject }); });
	await saveSettings('alerts', { adminEmails: ['control.room@wk-test.example'], emailEnabled: true, quietHours: { enabled: false, start: '22:00', end: '07:00' } } as any, 'test');
	const cust = await approvedCustomer('Acme Logistics', ['acme-logistics.example']);
	await approvedVehicle('TRK-4512');
	await approvedVehicle('TRK-4518');
	for (const b of BOXES) await mailbox(b, { last_cursor: new Date('2026-12-05T00:00:00Z') });
	// users: admin, Operations head, Finance head
	const depts = new Map((await q<any>('select id, name from departments')).map((d) => [d.name, d.id]));
	const pw = await hashPassword('TestPassword1234');
	for (const [email, role, dept] of [['admin@wk-test.example', 'admin', null], ['ops.head@wk-test.example', 'dept_head', 'Operations'], ['fin.head@wk-test.example', 'dept_head', 'Finance & Billing']] as const) {
		const u = await one<any>('insert into users (email, name, role, password_hash) values ($1,$1,$2,$3) returning id', [email, role, pw]);
		if (dept) await q('insert into user_departments values ($1,$2)', [u.id, depts.get(dept)]);
		cookies[role === 'admin' ? 'admin' : dept!] = (await passwordLogin(email, 'TestPassword1234') as any).cookie.split(';')[0];
	}

	// the same delay email arrives in all three mailboxes (CC), then a chaser on the thread 2 hours later
	src.add(BOXES, { id: 'delay', conversationId: 'c-delay', subject: DELAY, body: DELAY_BODY, at: '2026-12-08T13:00:00Z' });
	src.add(['ops@wk-test.example'], { id: 'delay-r', conversationId: 'c-delay', subject: `RE: ${DELAY}`, body: 'Still no update on this. Please respond.', at: '2026-12-08T14:30:00Z' });
	src.add(BOXES, { id: 'acc', subject: ACCIDENT, body: ACCIDENT_BODY, at: '2026-12-07T11:00:00Z' });
	src.add(['cs@wk-test.example'], { id: 'thanks', subject: THANKS, body: THANKS_BODY, at: '2026-12-07T14:00:00Z' });
	src.add(['billing@wk-test.example'], { id: 'polite', subject: POLITE, body: POLITE_BODY, at: '2026-12-07T15:00:00Z' });
	src.add(['ops@wk-test.example'], { id: 'hallu', subject: HALLU, body: HALLU_BODY, at: '2026-12-07T16:00:00Z' });
	src.add(['ops@wk-test.example'], { id: 'unknown', subject: UNKNOWN, body: UNKNOWN_BODY, at: '2026-12-07T17:00:00Z', from: 'qa@zenith-poly.example' });
	// received 6 Dec 22:00 Toronto time: older than D-1 when first seen
	src.add(['ops@wk-test.example'], { id: 'old', subject: OLD, body: 'This is an old complaint about a late truck.', at: '2026-12-07T03:00:00Z' });

	calls = scriptModel({
		[DELAY]: (p) => p.includes('Still no update')
			? { has_issue: true, issues: [issue({ title: 'Load stuck at Detroit terminal', evidence_quote: 'Still no update on this', criticality: 'High', is_followup_of_existing_issue: (p.match(/"id":"(\d+)"/) || [])[1] || null })], working: [] }
			: { has_issue: true, issues: [issue({ title: 'Load stuck at Detroit terminal', evidence_quote: 'has not moved from the Detroit terminal since yesterday', criticality: 'High', customer: 'Acme Logistics', vehicle_numbers: ['TRK-4512'] })], working: [] },
		[ACCIDENT]: { has_issue: true, issues: [issue({ title: 'Accident near Windsor, driver injured', category: 'Accident / Damage / Theft', department: 'Safety & Compliance', criticality: 'Critical', evidence_quote: 'was involved in an accident near Windsor at 6 am', vehicle_numbers: ['TRK-4518'] })], working: [] },
		[THANKS]: { has_issue: false, issues: [], working: [working({ evidence_quote: 'thank you for delivering all 12 pallets on time today' })] },
		[POLITE]: { has_issue: true, issues: [issue({ title: 'POD pending, payment blocked', category: 'Documentation / POD', department: 'Finance & Billing', evidence_quote: 'the POD for last week\'s delivery is still pending' })], working: [] },
		[HALLU]: { has_issue: true, issues: [issue({ title: 'Driver abusive at gate', category: 'Driver Behaviour', evidence_quote: 'the driver shouted at our security staff' })], working: [] },
		[UNKNOWN]: { has_issue: true, issues: [issue({ title: 'Cartons damaged at Laredo', category: 'Accident / Damage / Theft', department: 'Customer Service', customer: 'Zenith Polymers', evidence_quote: '14 cartons arrived damaged at our Laredo DC' })], working: [] },
	});
});
after(async () => { setNow(null); await closeDb(); });

const api = async (path: string, who = 'admin', init: RequestInit = {}) => {
	const res = await handle(new Request(`http://localhost${path}`, { ...init, headers: { cookie: cookies[who], 'content-type': 'application/json', ...(init.headers || {}) } }), '127.0.0.1');
	const text = await res.text();
	let body: any = text;
	try { body = JSON.parse(text); } catch { /* csv */ }
	return { status: res.status, body };
};

test('first run: dedupe across mailboxes, follow-up updates, out-of-window skipped', async () => {
	const r = await runAnalysis({ kind: 'manual', by: 'test', source: src });
	assert.equal(r.status, 'ok');
	const st = r.stats;
	assert.equal(st.skipped_out_of_window, 1, 'the 6 Dec email is logged, not analysed');
	assert.equal(st.skipped_duplicate, 4, 'the delay and accident emails are each seen in 2 more mailboxes');
	const delay = await q<any>("select * from issues where title like 'Load stuck%'");
	assert.equal(delay.length, 1, 'one issue for the CC\'d email plus its chaser');
	assert.equal(delay[0].followup_count, 1);
	assert.equal(delay[0].customer_verified, true);
	const old = await one<any>("select status from processed_emails where subject=$1", [OLD]);
	assert.equal(old.status, 'skipped_out_of_window');
	assert.equal((await one<any>("select count(*)::int n from issues where title like 'Old%'")).n, 0);
});

test('a re-run creates no duplicates and makes no model calls', async () => {
	const n = calls.length;
	const before = (await one<any>('select count(*)::int n from issues')).n;
	const r = await runAnalysis({ kind: 'scheduled', source: src });
	assert.equal(r.stats.new, 0);
	assert.equal((await one<any>('select count(*)::int n from issues')).n, before);
	assert.equal(calls.length, n);
});

test('exactly one Critical alert, across mailboxes and re-runs', async () => {
	const crit = await q<any>("select id from issues where criticality='Critical'");
	assert.equal(crit.length, 1);
	const alerts = await q<any>("select * from alerts where issue_id=$1", [crit[0].id]);
	assert.equal(alerts.filter((a) => a.status === 'sent').length, 1);
	assert.equal(sent.filter((s) => s.channel === 'email').length, 1);
});

test('hallucinated evidence is rejected and logged', async () => {
	assert.equal((await one<any>("select count(*)::int n from issues where title like 'Driver abusive%'")).n, 0);
	const v = await one<any>("select * from verification_results where verdict='rejected' and reason like 'Evidence quote not found%'");
	assert.ok(v, 'rejection recorded in the verification log');
});

test('a customer named in email is added to the masters automatically', async () => {
	const i = await one<any>("select * from issues where title like 'Cartons damaged%'");
	assert.equal(i.customer_verified, true);
	assert.equal(i.needs_entity_confirmation, false);
	const c = await one<any>("select status, source from customers where name='Zenith Polymers'");
	assert.equal(c.status, 'approved');
	assert.equal(c.source, 'email');
});

test('with automatic adding off, an unknown customer is kept unverified and proposed', async () => {
	await saveSettings('grounding', { autoApproveFromEmail: false } as any, 'test');
	src.add(['ops@wk-test.example'], { id: 'orion', subject: 'Wet pallets', body: 'Orion Plastics here. 3 pallets arrived wet at our Calgary DC.', at: '2026-12-08T14:00:00Z', from: 'qa@orion.example' });
	scriptModel({ 'Wet pallets': { has_issue: true, issues: [issue({ title: 'Wet pallets at Calgary', category: 'Accident / Damage / Theft', customer: 'Orion Plastics', evidence_quote: '3 pallets arrived wet at our Calgary DC' })], working: [] } });
	await runAnalysis({ kind: 'manual', source: src });
	const i = await one<any>("select * from issues where title='Wet pallets at Calgary'");
	assert.equal(i.customer_verified, false);
	assert.equal(i.needs_entity_confirmation, true);
	assert.equal((await one<any>("select status from customers where name='Orion Plastics'")).status, 'proposed');
	await saveSettings('grounding', { autoApproveFromEmail: true } as any, 'test');
});

test('a thank-you is Working Well; a polite email with a problem is an issue', async () => {
	assert.equal((await one<any>("select count(*)::int n from working_signals where evidence_quote like 'thank you for delivering%'")).n, 1);
	assert.equal((await one<any>("select count(*)::int n from issues i join processed_emails p on p.id=i.origin_email_id where p.subject=$1", [THANKS])).n, 0);
	assert.equal((await one<any>("select count(*)::int n from issues where title like 'POD pending%'")).n, 1);
});

test('Current list is sorted Critical first then oldest; department strip totals match the list', async () => {
	const list = await api('/api/issues/current?pageSize=100');
	assert.equal(list.status, 200);
	const order = ['Critical', 'High', 'Medium', 'Low'];
	const items = list.body.items;
	for (let k = 1; k < items.length; k++) {
		const a = order.indexOf(items[k - 1].criticality), b = order.indexOf(items[k].criticality);
		assert.ok(a < b || (a === b && new Date(items[k - 1].first_email_at) <= new Date(items[k].first_email_at)), 'sorted');
	}
	assert.equal(items[0].criticality, 'Critical');
	const sum = await api('/api/issues/current/summary');
	const stripTotal = sum.body.byDepartment.reduce((a: number, d: any) => a + d.total, 0);
	assert.equal(stripTotal, list.body.total);
	assert.equal(sum.body.tiles.total, list.body.total);
});

test('department heads see only their department, in lists, detail and export', async () => {
	const ops = await api('/api/issues/current?pageSize=100', 'Operations');
	assert.ok(ops.body.items.length > 0);
	assert.ok(ops.body.items.every((i: any) => i.department === 'Operations'));
	const pod = await one<any>("select id from issues where title like 'POD pending%'");
	assert.equal((await api(`/api/issues/${pod.id}`, 'Operations')).status, 404);
	assert.equal((await api(`/api/issues/${pod.id}`, 'Finance & Billing')).status, 200);
	const exp = await api('/api/issues/export?section=current', 'Operations');
	assert.equal(exp.status, 200);
	assert.ok(!String(exp.body).includes('POD pending'));
	assert.ok(String(exp.body).includes('Load stuck'));
});

test('user corrections are captured', async () => {
	const pod = await one<any>("select id from issues where title like 'POD pending%'");
	const r = await api(`/api/issues/${pod.id}`, 'admin', { method: 'PATCH', body: JSON.stringify({ criticality: 'Low', reason: 'Payment is not blocked yet' }) });
	assert.equal(r.status, 200);
	const c = await one<any>("select * from corrections where issue_id=$1 and kind='wrong_criticality'", [pod.id]);
	assert.ok(c);
	assert.equal(c.after.criticality, 'Low');
	const ev = await one<any>("select * from issue_events where issue_id=$1 and type='criticality'", [pod.id]);
	assert.equal(ev.reason, 'Payment is not blocked yet');
});

test('escalation: key account raises one level and is audited', async () => {
	await q("update customers set key_account=true where name='Acme Logistics'");
	(await import('../server/kb/entities')).resetMasters();
	src.add(['ops@wk-test.example'], { id: 'ka', subject: 'Short delivery', body: 'Acme Logistics: 3 boxes short on the Pune delivery today.', at: '2026-12-08T14:10:00Z' });
	scriptModel({ 'Short delivery': { has_issue: true, issues: [issue({ title: 'Short delivery Pune', category: 'Accident / Damage / Theft', customer: 'Acme Logistics', criticality: 'Medium', evidence_quote: '3 boxes short on the Pune delivery today' })], working: [] } });
	await runAnalysis({ kind: 'manual', source: src });
	const i = await one<any>("select * from issues where title='Short delivery Pune'");
	assert.equal(i.base_criticality, 'Medium');
	assert.equal(i.criticality, 'High');
	assert.ok(i.escalations.some((e: any) => e.rule === 'key_account'));
	assert.ok(await one<any>("select 1 from issue_events where issue_id=$1 and type='escalated'", [i.id]));
});

test('at midnight issues move to Historical with status, owner and notes kept', async () => {
	const d = await one<any>("select id from issues where title like 'Load stuck%'");
	const admin = await one<any>("select id from users where role='admin'");
	await api(`/api/issues/${d.id}`, 'admin', { method: 'PATCH', body: JSON.stringify({ status: 'in_progress', owner_user_id: admin.id, note: 'Called the hub' }) });
	setNow(new Date('2026-12-10T05:30:00Z')); // 00:30 Toronto time on 10 Dec: 8 Dec is now outside D / D-1
	resetSettingsCache();
	const moved = await moveAged();
	assert.ok(moved >= 1);
	const i = await one<any>('select * from issues where id=$1', [d.id]);
	assert.ok(i.moved_to_historical_at);
	assert.equal(i.status, 'in_progress');
	assert.equal(i.owner_user_id, admin.id);
	assert.ok(await one<any>("select 1 from issue_events where issue_id=$1 and type='note'", [d.id]));
	const cur = await api('/api/issues/current?pageSize=100');
	assert.ok(!cur.body.items.some((x: any) => x.id === d.id));
	const hist = await api('/api/issues/historical?pageSize=100');
	assert.ok(hist.body.items.some((x: any) => x.id === d.id));
	setNow(NOW);
});

test('the matrix caps the range at 12 months', async () => {
	const r = await api('/api/matrix?tab=customers&lens=repeat&from=2024-01&to=2026-12');
	assert.equal(r.status, 200);
	assert.equal(r.body.months.length, 12);
});

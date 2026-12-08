/**
 * Demo data (synthetic only): approved masters, 12 months of historical issues and working-well records with
 * repeat customers, vehicles and offenders (some improving, some worsening), then one analysis run over the
 * synthetic emails for today and yesterday.
 *   npm run seed-demo            (needs an empty database, or --force to add anyway)
 */
import '../server/env';
import { ensureSchema, getPool, q, one } from '../server/db';
import { seedDefaults } from '../server/setup';
import { CUSTOMERS, VEHICLES, MARKET_VEHICLES, PARTIES, rng } from '../server/synthetic';
import { getSettings } from '../server/settings';
import { currentWindow, addDays } from '../server/time';
import { runAnalysis } from '../server/pipeline/run';
import { demoSource } from '../server/mail/demoSource';
import { resetMasters } from '../server/kb/entities';
import bcrypt from 'bcryptjs';

await ensureSchema();
await seedDefaults();
if ((await one<{ n: number }>('select count(*)::int n from issues'))!.n > 0 && !process.argv.includes('--force')) {
	console.log('The database already has issues; run with --force to add demo data anyway.');
	await getPool().end();
	process.exit(0);
}
const s = await getSettings();
const depts = new Map((await q<any>('select id, name from departments')).map((d) => [d.name, d.id]));
const cats = new Map((await q<any>('select id, name from categories where parent_id is null')).map((c) => [c.name, c.id]));

for (const c of CUSTOMERS) await q("insert into customers (name, aliases, email_domains, key_account, status, source) values ($1,$2,$3,$4,'approved','demo')", [c.name, c.aliases, c.email_domains, c.key_account]);
for (const v of VEHICLES) await q("insert into vehicles (registration, ownership, status, source) values ($1,'owned','approved','demo') on conflict (registration) do update set status='approved'", [v]);
for (const v of MARKET_VEHICLES) await q("insert into vehicles (registration, ownership, status, source) values ($1,'market','approved','demo') on conflict (registration) do update set status='approved'", [v]);
for (const p of PARTIES) await q("insert into parties (name, type, aliases, department_id, status, source) values ($1,$2,$3,$4,'approved','demo')", [p.name, p.type, p.aliases, depts.get(p.department) || null]);
await q("insert into routing_rules (kind, pattern, department_id, priority, note) values ('keyword','out of service',$1,10,'Inspections and out-of-service orders go to Safety & Compliance'), ('keyword','carta porte',$2,20,'Cross-border paperwork: Operations')", [depts.get('Safety & Compliance'), depts.get('Operations')]);
resetMasters();

// demo users: a department head and a viewer
const pw = await bcrypt.hash('DemoPassword1234', 11);
const head = await one<any>("insert into users (email, name, role, password_hash) values ('ops.head@wheelking-ops.example','Operations head','dept_head',$1) on conflict (email) do update set role='dept_head' returning id", [pw]);
await q('insert into user_departments values ($1,$2) on conflict do nothing', [head.id, depts.get('Operations')]);
await q('update departments set head_user_id=$1 where name=$2', [head.id, 'Operations']);
const viewer = await one<any>("insert into users (email, name, role, password_hash) values ('finance.viewer@wheelking-ops.example','Finance viewer','viewer',$1) on conflict (email) do update set role='viewer' returning id", [pw]);
await q('insert into user_departments values ($1,$2) on conflict do nothing', [viewer.id, depts.get('Finance & Billing')]);

const customers = await q<any>('select id, name from customers');
const vehicles = await q<any>('select id, registration from vehicles');
const parties = await q<any>('select id, name, type, department_id from parties');
const mbox = (await one<any>('select id from mailboxes order by id limit 1'))?.id || (await one<any>("insert into mailboxes (address) values ('ops@wheelking-ops.example') returning id")).id;

const r = rng(7);
const w = currentWindow(s.general.timezone, s.analysis.windowDays);
const lastHist = addDays(w.firstDay, -1);
const CAT_DEPT: Record<string, string> = { 'Delivery Delay': 'Operations', 'Breakdown / Vehicle Issue': 'Fleet Maintenance', 'Accident / Damage / Theft': 'Safety & Compliance', 'Billing & Payment': 'Finance & Billing', 'Documentation / POD': 'Operations', 'Driver Behaviour': 'Operations', 'Customer Complaint / Escalation': 'Customer Service', 'Vendor / Partner Carrier': 'Vendor Management', 'Compliance / Legal / Regulatory': 'Safety & Compliance', Other: 'Operations' };
const TITLES: Record<string, string[]> = {
	'Delivery Delay': ['Delivery missed the unloading appointment', 'Load delivered late', 'Pickup missed'],
	'Breakdown / Vehicle Issue': ['Tractor broke down on the highway', 'Blown tire, road service needed'],
	'Accident / Damage / Theft': ['Cargo damaged at unloading', 'Shortage found with seal broken'],
	'Billing & Payment': ['Invoice rate mismatch', 'Payment on hold over detention charges'],
	'Documentation / POD': ['POD pending for completed deliveries', 'Carta Porte missing before the border'],
	'Driver Behaviour': ['Driver rude at customer gate', 'Driver not reachable during trip'],
	'Customer Complaint / Escalation': ['Customer unhappy with lane service', 'Escalation over repeated failures'],
	'Vendor / Partner Carrier': ['Partner carrier did not cover the load'],
	'Compliance / Legal / Regulatory': ['Truck placed out of service at inspection', 'Held at the border for paperwork'],
	Other: ['General service issue'],
};
const catNames = Object.keys(TITLES);
// trend profiles: index into customers / parties / vehicles
const profile = (i: number) => (['worsening', 'improving', 'stable', 'improving', 'worsening', 'stable', 'stable', 'improving', 'stable', 'worsening'][i % 10]);
const monthsBack = 12;
let n = 0;
const base = new Date(`${lastHist}T12:00:00Z`);
for (let mb = monthsBack - 1; mb >= 0; mb--) {
	const t = (monthsBack - 1 - mb) / (monthsBack - 1); // 0 oldest … 1 newest
	for (const [ci, c] of customers.entries()) {
		const p = profile(ci);
		const lambda = p === 'worsening' ? 1 + 6 * t : p === 'improving' ? 7 - 6 * t : 3;
		const count = Math.max(0, Math.round(lambda + (r() - 0.5) * 2));
		for (let k = 0; k < count; k++) {
			const day = new Date(base.getTime() - (mb * 30 + Math.floor(r() * 28)) * 86400_000).toISOString().slice(0, 10);
			if (day >= w.firstDay) continue;
			const cat = catNames[Math.floor(r() * (catNames.length - 1))];
			const party = r() < 0.75 ? parties[(ci + Math.floor(r() * 3)) % parties.length] : null;
			const veh = r() < 0.7 ? vehicles[(ci * 2 + Math.floor(r() * 3)) % vehicles.length] : null;
			const crit = r() < 0.08 ? 'Critical' : r() < 0.4 ? 'High' : r() < 0.8 ? 'Medium' : 'Low';
			const status = mb > 0 ? (r() < 0.85 ? 'resolved' : r() < 0.5 ? 'dismissed' : 'open') : (r() < 0.5 ? 'resolved' : 'in_progress');
			const title = TITLES[cat][Math.floor(r() * TITLES[cat].length)];
			const at = new Date(`${day}T${String(8 + Math.floor(r() * 10)).padStart(2, '0')}:15:00+05:30`);
			const e = await one<any>(`insert into processed_emails (ledger_key, content_hash, conversation_id, first_mailbox_id, received_at, email_day, subject, sender, status, reason)
				values ($1,'demo',$2,$3,$4,$5,$6,'customer@example.com','analysed','demo history') returning id`, [`demo:${n}`, `demo-conv-${n}`, mbox, at, day, title]);
			const issue = await one<any>(`insert into issues (title, summary, category_id, criticality, base_criticality, criticality_reason, department_id, department_source, customer_id, customer_verified, vehicles, party_id, party_type, party_verified,
				action_required, evidence_quote, confidence, verification, status, origin_email_id, conversation_id, email_day, first_email_at, last_activity_at, moved_to_historical_at, resolved_at, false_positive)
				values ($1,$2,$3,$4,$4,'Demo history',$5,'model',$6,true,$7,$8::int,$9,$8::int is not null,'Follow up with the customer',$10,0.85,'verified',$15,$11,$12,$13,$14,$14,now(),$16::timestamptz,$17::boolean) returning id`,
				[`${title} - ${c.name.split(' ')[0]}`, `${title} for ${c.name}. Synthetic demo record.`, cats.get(cat), crit, depts.get(CAT_DEPT[cat]), c.id,
					JSON.stringify(veh ? [{ reg: veh.registration, vehicle_id: veh.id, verified: true }] : []), party?.id || null, party?.type || null,
					`${title.toLowerCase()}`, e.id, `demo-conv-${n}`, day, at, status, status === 'resolved' ? at : null, status === 'dismissed' && r() < 0.3]);
			await q("insert into issue_emails (issue_id, email_id, role, evidence_quote) values ($1,$2,'origin',$3)", [issue.id, e.id, title.toLowerCase()]);
			await q("insert into issue_events (issue_id, type, after, reason) values ($1,'created',$2,'Demo history')", [issue.id, JSON.stringify({ criticality: crit })]);
			n++;
		}
		// working-well: more for improving customers
		const pos = Math.max(0, Math.round((p === 'improving' ? 1 + 4 * t : p === 'worsening' ? 2 - 1.5 * t : 1.5) + (r() - 0.5)));
		for (let k = 0; k < pos; k++) {
			const day = new Date(base.getTime() - (mb * 30 + Math.floor(r() * 28)) * 86400_000).toISOString().slice(0, 10);
			if (day >= w.firstDay) continue;
			const type = ['positive_feedback', 'sla_met', 'resolved_confirmed', 'clean_handling'][Math.floor(r() * 4)];
			await q("insert into working_signals (type, summary, department_id, customer_id, customer_verified, vehicles, evidence_quote, confidence, verification, email_day) values ($1,$2,$3,$4,true,'[]',$5,0.85,'verified',$6)",
				[type, `${c.name}: ${type.replace('_', ' ')}`, depts.get('Customer Service'), c.id, 'thank you for the excellent service', day]);
		}
	}
}
console.log(`${n} historical issues created over ${monthsBack} months`);
const run = await runAnalysis({ kind: 'manual', by: 'seed-demo', source: demoSource });
console.log('Demo run for today and yesterday:', run.stats);
console.log('Demo users (password DemoPassword1234): ops.head@wheelking-ops.example (Operations head), finance.viewer@wheelking-ops.example (viewer)');
await getPool().end();

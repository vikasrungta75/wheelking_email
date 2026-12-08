/**
 * First-run defaults (idempotent): roles, starting departments and categories (spec §4, until Wheel King sends
 * theirs), prompt version 1, starter glossary and service standards, synthetic few-shot examples, the golden
 * evaluation set, mailboxes from .env and the first administrator.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { q, one } from './db';
import { DEFAULT_EXTRACTOR, DEFAULT_CRITIC } from './pipeline/prompts';
import { resetTaxonomy } from './kb/taxonomy';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_DEPARTMENTS = ['Operations', 'Customer Service', 'Finance & Billing', 'Fleet Maintenance', 'Safety & Compliance', 'Vendor Management'];
export const DEFAULT_CATEGORIES: { name: string; description: string; subs?: string[] }[] = [
	{ name: 'Delivery Delay', description: 'Late or missed pickup or delivery, ETA slipping', subs: ['Missed pickup', 'Late delivery', 'Transit delay'] },
	{ name: 'Breakdown / Vehicle Issue', description: 'Breakdown, tyre, engine or other vehicle problem', subs: ['Breakdown', 'Tyre', 'Maintenance due'] },
	{ name: 'Accident / Damage / Theft', description: 'Accident, injury, cargo damage, shortage or theft', subs: ['Accident', 'Cargo damage', 'Theft / pilferage'] },
	{ name: 'Billing & Payment', description: 'Invoices, disputes, short payment, payment blocks', subs: ['Invoice query', 'Payment delay', 'Dispute'] },
	{ name: 'Documentation / POD', description: 'POD, LR, e-way bill and other documents missing or wrong', subs: ['POD missing', 'E-way bill', 'LR / consignment note'] },
	{ name: 'Driver Behaviour', description: 'Driver conduct, absence, rash driving, unreachable', subs: [] },
	{ name: 'Customer Complaint / Escalation', description: 'Complaints, escalations, threats to stop business', subs: [] },
	{ name: 'Vendor / Market Vehicle', description: 'Vendor and market (hired) vehicle problems', subs: [] },
	{ name: 'Compliance / Legal / RTO', description: 'RTO, police, challan, permits, legal notices', subs: ['RTO / challan', 'Permit', 'Legal notice'] },
	{ name: 'Other', description: 'Anything that needs action and fits nowhere else', subs: [] },
];

const GLOSSARY: [string, string][] = [
	['POD', 'Proof of delivery: the signed delivery copy; needed before invoicing.'],
	['LR', 'Lorry receipt / consignment note issued when goods are booked.'],
	['E-way bill', 'Mandatory GST document for moving goods above the threshold value; must be valid for the whole trip.'],
	['Market vehicle', 'A hired vehicle from an outside vendor, not part of the own fleet.'],
	['FTL / PTL', 'Full truckload / part truckload.'],
	['TAT', 'Turnaround time: agreed transit time from pickup to delivery.'],
	['Detention', 'Waiting time at the loading or unloading point beyond the free time, usually chargeable.'],
	['RTO', 'Regional Transport Office: issues permits and challans (fines).'],
	['Challan', 'A fine issued by traffic police or the RTO.'],
	['BH series', 'Bharat series registration (e.g. 22BH1234AA) for vehicles that move between states.'],
];
const SOPS: [string, string, string][] = [
	['sop', 'On-time and delay', 'Delivery is on time if it is within the agreed TAT and slot. A delay of more than 2 hours against the committed ETA, or a missed delivery slot, is a breach and must be reported to the customer with a revised ETA.'],
	['sop', 'Escalation matrix', 'Critical: department head and management are informed immediately and act the same day. High: department head within 24 hours. Medium: owner follows up within 3 working days. Low: tracked.'],
	['sop', 'Documents', 'POD must be uploaded within 24 hours of delivery. Invoices are raised only after POD. E-way bills must be extended before expiry when a trip is delayed.'],
];

const FEW_SHOT = [
	{ label: 'positive', title: 'Delay with SLA breach', email: { subject: 'Consignment still not delivered', from: 'logistics@example-customer.in', body: 'Our consignment on vehicle MH 12 AB 1234 was due at our Pune plant yesterday by 6 pm. It has still not reached and our line will stop at 2 pm today. Please share the exact ETA immediately.' },
		expected: { has_issue: true, issues: [{ title: 'Pune plant delivery overdue, line stops at 2 pm', category: 'Delivery Delay', criticality: 'Critical', vehicle_numbers: ['MH12AB1234'], evidence_quote: 'our line will stop at 2 pm today' }], working: [] } },
	{ label: 'negative', title: 'Polite FYI with no ask', email: { subject: 'Holiday schedule', from: 'admin@example-customer.in', body: 'Dear team, please note our warehouse will be closed on 26 January. Thanks and regards.' },
		expected: { has_issue: false, issues: [], working: [] } },
	{ label: 'working', title: 'Explicit thanks', email: { subject: 'Re: Delivery at Nashik', from: 'stores@example-customer.in', body: 'Received all 24 pallets in perfect condition and well before the slot. Thank you for the excellent service, please convey our thanks to the driver.' },
		expected: { has_issue: false, issues: [], working: [{ type: 'positive_feedback', evidence_quote: 'Thank you for the excellent service' }, { type: 'sla_met', evidence_quote: 'well before the slot' }] } },
	{ label: 'negative', title: 'Thanks but a problem remains', email: { subject: 'Re: Invoice 4471', from: 'accounts@example-customer.in', body: 'Thanks for the update. However the invoice still shows the old rate of 42,000 instead of the agreed 38,500. We cannot process payment until it is corrected.' },
		expected: { has_issue: true, issues: [{ category: 'Billing & Payment', criticality: 'High', evidence_quote: 'We cannot process payment until it is corrected' }], working: [] } },
];

export async function seedDefaults() {
	if (!(await one('select 1 from departments limit 1'))) {
		for (const [i, d] of DEFAULT_DEPARTMENTS.entries()) await q('insert into departments (name, sort) values ($1,$2) on conflict do nothing', [d, (i + 1) * 10]);
	}
	if (!(await one('select 1 from categories limit 1'))) {
		for (const [i, c] of DEFAULT_CATEGORIES.entries()) {
			const r = await one<{ id: number }>('insert into categories (name, description, sort) values ($1,$2,$3) returning id', [c.name, c.description, (i + 1) * 10]);
			for (const s of c.subs || []) await q('insert into categories (name, parent_id) values ($1,$2)', [s, r!.id]);
		}
	}
	resetTaxonomy();
	if (!(await one("select 1 from prompt_versions where name='extractor'"))) await q("insert into prompt_versions (name, version, body, status, note, created_by, published_at) values ('extractor',1,$1,'live','Initial version','setup',now())", [DEFAULT_EXTRACTOR]);
	if (!(await one("select 1 from prompt_versions where name='critic'"))) await q("insert into prompt_versions (name, version, body, status, note, created_by, published_at) values ('critic',1,$1,'live','Initial version','setup',now())", [DEFAULT_CRITIC]);
	if (!(await one('select 1 from kb_entries limit 1'))) {
		for (const [t, b] of GLOSSARY) await q("insert into kb_entries (kind, title, body, updated_by) values ('glossary',$1,$2,'setup')", [t, b]);
		for (const [k, t, b] of SOPS) await q("insert into kb_entries (kind, title, body, updated_by) values ($1,$2,$3,'setup')", [k, t, b]);
	}
	if (!(await one('select 1 from few_shot_examples limit 1'))) {
		for (const f of FEW_SHOT) await q("insert into few_shot_examples (label, title, email, expected, source, created_by) values ($1,$2,$3,$4,'seed','setup')", [f.label, f.title, f.email, f.expected]);
	}
	if (!(await one('select 1 from golden_cases limit 1'))) {
		const file = path.join(root, 'seed', 'golden', 'golden-cases.json');
		if (fs.existsSync(file)) for (const g of JSON.parse(fs.readFileSync(file, 'utf8'))) await q("insert into golden_cases (name, email, expected, source) values ($1,$2,$3,'seed')", [g.name, g.email, g.expected]);
	}
	for (const a of (process.env.MAILBOXES || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) await q('insert into mailboxes (address) values ($1) on conflict do nothing', [a]);
	if (!(await one('select 1 from users limit 1')) && process.env.ADMIN_EMAIL) {
		const hash = process.env.ADMIN_PASSWORD ? await bcrypt.hash(process.env.ADMIN_PASSWORD, 11) : null;
		await q("insert into users (email, name, role, password_hash) values ($1,$2,'admin',$3)", [process.env.ADMIN_EMAIL.toLowerCase(), process.env.ADMIN_NAME || 'Administrator', hash]);
		console.log(`[setup] administrator ${process.env.ADMIN_EMAIL} created`);
	}
}

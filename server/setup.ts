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
	{ name: 'Delivery Delay', description: 'Late or missed pickup or delivery, ETA slipping, missed appointment', subs: ['Missed pickup', 'Late delivery', 'Missed appointment', 'Border crossing delay'] },
	{ name: 'Breakdown / Vehicle Issue', description: 'Breakdown, tire, engine, reefer unit or other equipment problem', subs: ['Breakdown', 'Tire', 'Reefer unit', 'Maintenance due'] },
	{ name: 'Accident / Damage / Theft', description: 'Accident, injury, cargo damage, shortage, temperature excursion or theft', subs: ['Accident', 'Cargo damage / OS&D', 'Temperature excursion', 'Theft'] },
	{ name: 'Billing & Payment', description: 'Invoices, accessorials, disputes, short payment, payment holds', subs: ['Invoice query', 'Accessorial dispute', 'Payment delay', 'Detention / lumper charges'] },
	{ name: 'Documentation / POD', description: 'POD, BOL, customs and other paperwork missing or wrong', subs: ['POD missing', 'BOL', 'Customs paperwork', 'Rate confirmation'] },
	{ name: 'Driver Behaviour', description: 'Driver conduct, no-show, unsafe driving, unreachable, HOS abuse', subs: [] },
	{ name: 'Customer Complaint / Escalation', description: 'Complaints, escalations, threats to move freight elsewhere', subs: [] },
	{ name: 'Vendor / Partner Carrier', description: 'Problems with partner carriers, brokers, owner-operators, repair shops and other vendors', subs: [] },
	{ name: 'Compliance / Legal / Regulatory', description: 'DOT / MTO / SCT inspections, out-of-service orders, ELD / HOS violations, permits, IFTA, customs holds, legal notices', subs: ['Inspection / out of service', 'ELD / HOS violation', 'Customs / border hold', 'Permit / IFTA / IRP', 'Legal notice'] },
	{ name: 'Other', description: 'Anything that needs action and fits nowhere else', subs: [] },
];

const GLOSSARY: [string, string][] = [
	['POD', 'Proof of delivery: the signed delivery receipt; needed before invoicing.'],
	['BOL', 'Bill of lading: the shipping document issued at pickup.'],
	['OS&D', 'Over, short and damaged: exceptions noted at delivery.'],
	['FTL / LTL', 'Full truckload / less than truckload.'],
	['Detention', 'Time waiting at a shipper or receiver beyond the free time (usually 2 hours), billable to the customer.'],
	['Lumper', 'Third-party labour that unloads freight at a receiver; the fee is usually reimbursed by the customer.'],
	['Accessorial', 'A charge on top of the line-haul rate: detention, layover, lumper, fuel surcharge and so on.'],
	['Reefer', 'Refrigerated trailer; temperature excursions put the load at risk.'],
	['HOS / ELD', 'Hours of service rules, recorded on the electronic logging device.'],
	['Out of service (OOS)', 'A driver or vehicle ordered off the road after a roadside inspection until the defect is fixed.'],
	['DOT / FMCSA / MTO / CVOR / SCT', 'Regulators: US DOT and FMCSA, Ontario Ministry of Transportation and its CVOR safety record, Mexico\'s SCT.'],
	['PARS / PAPS / ACE / ACI', 'Pre-arrival numbers and e-manifests for crossing into Canada (PARS, ACI) and the US (PAPS, ACE); a missing or wrong one holds the truck at the border.'],
	['CBSA / CBP', 'Canada Border Services Agency / US Customs and Border Protection.'],
	['Carta Porte / pedimento', 'Mexican transport waybill complement and customs declaration; both are required for cross-border loads.'],
	['IFTA / IRP', 'Fuel-tax and apportioned registration agreements for trucks that run in several states and provinces.'],
	['Partner carrier', 'An outside carrier or owner-operator hauling a load for Wheel King.'],
];
const SOPS: [string, string, string][] = [
	['sop', 'On-time and delay', 'Delivery is on time if it is within the booked appointment. A delay of more than 2 hours against the committed ETA, or a missed appointment, is a service failure and must be reported to the customer with a revised ETA.'],
	['sop', 'Escalation matrix', 'Critical: department head and management are informed immediately and act the same day. High: department head within 24 hours. Medium: owner follows up within 3 business days. Low: tracked.'],
	['sop', 'Documents', 'POD must be uploaded within 24 hours of delivery. Invoices are raised only after POD. Cross-border loads need PARS / PAPS, e-manifest and, for Mexico, Carta Porte before the truck reaches the border.'],
];

const FEW_SHOT = [
	{ label: 'positive', title: 'Delay with production impact', email: { subject: 'Load still not delivered', from: 'logistics@example-customer.com', body: 'Our load on truck 4512 was due at our Brampton plant yesterday by 6 pm. It has still not arrived and our line will stop at 2 pm today. Please share the exact ETA immediately.' },
		expected: { has_issue: true, issues: [{ title: 'Brampton plant delivery overdue, line stops at 2 pm', category: 'Delivery Delay', criticality: 'Critical', vehicle_numbers: ['TRK-4512'], evidence_quote: 'our line will stop at 2 pm today' }], working: [] } },
	{ label: 'negative', title: 'Polite FYI with no ask', email: { subject: 'Holiday schedule', from: 'admin@example-customer.com', body: 'Hi team, please note our warehouse will be closed on Victoria Day. Thanks and regards.' },
		expected: { has_issue: false, issues: [], working: [] } },
	{ label: 'working', title: 'Explicit thanks', email: { subject: 'Re: Delivery at Laredo', from: 'receiving@example-customer.com', body: 'Received all 24 pallets in perfect condition and well ahead of the appointment. Thank you for the excellent service, please pass our thanks to the driver.' },
		expected: { has_issue: false, issues: [], working: [{ type: 'positive_feedback', evidence_quote: 'Thank you for the excellent service' }, { type: 'sla_met', evidence_quote: 'well ahead of the appointment' }] } },
	{ label: 'negative', title: 'Thanks but a problem remains', email: { subject: 'Re: Invoice 4471', from: 'ap@example-customer.com', body: 'Thanks for the update. However the invoice still shows the old rate of $4,200 instead of the agreed $3,850. We cannot process payment until it is corrected.' },
		expected: { has_issue: true, issues: [{ category: 'Billing & Payment', criticality: 'High', evidence_quote: 'We cannot process payment until it is corrected' }], working: [] } },
	{ label: 'positive', title: 'Exception report with one real exception', email: { subject: 'Daily reefer temperature exceptions', from: 'noreply@telematics.example', body: 'Reefer temperature exceptions, last 24 hours\nTrailer 53012 | Setpoint 34F | Actual 47F for 3 h 10 min | Load 88231 | Customer Northwind Foods\nTrailer 53044 | Setpoint 0F | Actual 1F for 12 min | Load 88240 | within tolerance' },
		expected: { has_issue: true, issues: [{ title: 'Trailer 53012 reefer above setpoint for 3 hours, load 88231', category: 'Accident / Damage / Theft', criticality: 'High', vehicle_numbers: ['TRL-53012'], evidence_quote: 'Trailer 53012 | Setpoint 34F | Actual 47F for 3 h 10 min' }], working: [] } },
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

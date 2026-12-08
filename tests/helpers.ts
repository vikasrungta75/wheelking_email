import './_env';
import { getPool, ensureSchema, q, one } from '../server/db';
import { seedDefaults } from '../server/setup';
import { resetSettingsCache } from '../server/settings';
import { resetMasters } from '../server/kb/entities';
import { setTestModel } from '../server/ai/llm';
import { setTestSender } from '../server/alerts/notify';
import type { MailSource, SourceMessage } from '../server/mail/source';
import type { CandidateIssue, CandidateWorking, Extraction } from '../server/pipeline/schema';

/** Drops and recreates the schema, then seeds the default departments, categories, prompts and golden set. */
export async function resetDb() {
	await q('drop schema public cascade');
	await q('create schema public');
	resetSettingsCache();
	resetMasters();
	await ensureSchema();
	await seedDefaults();
}

export const closeDb = async () => { setTestModel(null); setTestSender(null); await getPool().end(); };

/** Fake mail source: messages per mailbox address; filtered like Graph's receivedDateTime query. */
export class FakeSource implements MailSource {
	name = 'fake';
	boxes = new Map<string, SourceMessage[]>();
	add(mailboxes: string[], m: Partial<SourceMessage> & { id: string; subject: string; body: string; at: string; from?: string }) {
		for (const mb of mailboxes) {
			const at = new Date(m.at);
			const msg: SourceMessage = { graphId: `${m.id}-${mb}`, internetMessageId: `<${m.id}@test.example>`, conversationId: m.conversationId ?? `conv-${m.id}`, receivedAt: at, sentAt: at, from: m.from || 'ops@acme-logistics.example', fromName: '', to: [mb], cc: [], subject: m.subject, body: m.body, webLink: null, folder: 'inbox' };
			this.boxes.set(mb, [...(this.boxes.get(mb) || []), msg]);
		}
	}
	async list(mailbox: string, _f: string[], since: Date, until?: Date) {
		return (this.boxes.get(mailbox) || []).filter((m) => m.receivedAt >= since && (!until || m.receivedAt < until)).sort((a, b) => +a.receivedAt - +b.receivedAt);
	}
	async thread() { return []; }
}

export const issue = (o: Partial<CandidateIssue> & { title: string; evidence_quote: string }): CandidateIssue => ({
	summary: o.title, category: 'Delivery Delay', sub_category: null, criticality: 'Medium', criticality_reason: 'test', department: 'Operations', customer: null, vehicle_numbers: [],
	responsible_party: { type: 'unknown', name: null }, action_required: 'Follow up', deadline_mentioned: null, is_followup_of_existing_issue: null, confidence: 0.9, ...o,
});
export const working = (o: Partial<CandidateWorking> & { evidence_quote: string }): CandidateWorking => ({ type: 'positive_feedback', summary: 'Customer thanked the team', department: 'Operations', customer: null, vehicle_numbers: [], confidence: 0.9, ...o });

/**
 * Scripted model: the extractor's answer is looked up by the email subject; the critic agrees unless told otherwise.
 * Records every call so tests can count them.
 */
export function scriptModel(bySubject: Record<string, Extraction | ((prompt: string) => Extraction)>, critic: (prompt: string) => any = () => null) {
	const calls: { purpose: string; subject: string }[] = [];
	setTestModel((c) => {
		const block = c.prompt.slice(c.prompt.indexOf('<<EMAIL>>'));
		const subject = (block.match(/Subject: (.*)/) || [])[1]?.trim() || '';
		calls.push({ purpose: c.purpose, subject });
		if (c.purpose === 'critic') return critic(c.prompt) || { evidence_supported: true, entity_check_ok: true, criticality_justified: true, suggested_criticality: null, deadline_stated: true, verdict: 'verified', reason: 'ok', agreement: 1 };
		const key = Object.keys(bySubject).find((k) => subject.replace(/^(re|fw|fwd):\s*/i, '') === k);
		const v = key ? bySubject[key] : { has_issue: false, issues: [], working: [] };
		return typeof v === 'function' ? v(c.prompt) : v;
	});
	return calls;
}

export async function mailbox(address: string, extra: Record<string, unknown> = {}) {
	const r = await one<{ id: number }>('insert into mailboxes (address) values ($1) returning id', [address]);
	for (const [k, v] of Object.entries(extra)) await q(`update mailboxes set ${k}=$2 where id=$1`, [r!.id, v]);
	return r!.id;
}

export async function approvedCustomer(name: string, domains: string[], keyAccount = false) {
	const r = await one<{ id: number }>("insert into customers (name, aliases, email_domains, key_account, status, source) values ($1,'{}',$2,$3,'approved','test') returning id", [name, domains, keyAccount]);
	resetMasters();
	return r!.id;
}
export async function approvedVehicle(reg: string) {
	const r = await one<{ id: number }>("insert into vehicles (registration, ownership, status, source) values ($1,'owned','approved','test') returning id", [reg]);
	resetMasters();
	return r!.id;
}

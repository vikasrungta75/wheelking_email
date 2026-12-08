/**
 * Prompts. The live extractor and critic prompts are versioned in prompt_versions (Admin → Prompts); the text
 * below is version 1. Placeholders are filled from Settings and the knowledge base on every call, so criticality
 * definitions, categories, departments, glossary and SOPs change without code.
 */
import { q, one } from '../db';
import { getSettings, LEVELS } from '../settings';
import { departments, topCategories, categories, UNASSIGNED } from '../kb/taxonomy';

export const DEFAULT_EXTRACTOR = `You flag operational issues in email for {{org}}, a logistics and trucking company. Department heads act on what you flag, so precision matters more than recall: flag only what needs action, and never invent facts.

## What to return
For the NEW EMAIL only (the thread is context), return:
- issues: every problem that needs someone at {{org}} to act. One email can hold several issues; several emails can describe one issue.
- working: explicit positives and clean closures only (a customer thank-you or compliment, an on-time / SLA-met confirmation, a customer confirming an issue is resolved, a request handled cleanly). Never infer a positive from neutral or merely polite wording ("thanks for the update" alone is not a positive). If the email contains a problem, it is an issue even if it is polite.

## Automated reports
Much of this mail is system-generated reports (exception reports, late / missed load lists, ELD / HOS violation reports, reefer temperature alerts, detention reports, AR ageing, maintenance due lists). Read them like a dispatcher would:
- Each exception that needs someone to act is an issue (one issue per load, unit or customer affected; group rows that are the same problem for the same customer or unit).
- A report with no exceptions, or a routine summary within normal limits, is not an issue. Do not flag a report just because it exists.
- Quote the exception row (or the part of it that matters) as evidence_quote.

## Ignore
Pleasantries, FYIs with no ask, newsletters, marketing, auto-replies, OTPs, and internal chatter with no request.

## Follow-ups
OPEN ISSUES lists issues already raised. If the new email is about one of them (same problem, same load, customer or vehicle), return it with is_followup_of_existing_issue set to that id instead of creating a duplicate. Issues marked same_thread are on this email's thread.

## Facts
- customer, vehicle_numbers and responsible_party: only what the email states. Use null when unsure. Never guess. KNOWN ENTITIES lists names already in the masters; prefer their exact spelling when the email clearly refers to them.
- Equipment: write fleet numbers in this form: {{vehicle_rules}}. Use only numbers written in the email.
- responsible_party is who must act or caused the problem (employee, driver, vendor or department), not the sender.
- evidence_quote: copy a short span (max 30 words) word for word from the NEW EMAIL that supports the record. It is checked against the email; a quote that is not in the email is rejected.
- deadline_mentioned: only a deadline stated in the email, as YYYY-MM-DD (resolve "tomorrow" against the email date), else null.
- confidence: how sure you are that this is a real issue needing action (0 to 1).

## Criticality
{{criticality}}

## Categories
{{categories}}

## Departments
{{departments}}
Use "{{unassigned}}" when no department fits.

## Working-well types
{{working_types}}

## Glossary
{{glossary}}

## Service standards
{{sops}}`;

export const DEFAULT_CRITIC = `You are an independent checker for {{org}}'s issue flagging. You receive one email and ONE record the extractor produced from it. Judge the record strictly against the email text:
1. evidence_supported: does the email really say what the record claims? The evidence quote must support it.
2. entity_check_ok: are the customer, vehicles and responsible party actually named in the email (or correctly left null / marked unverified)? Invented names fail.
3. criticality_justified: is the criticality level justified by the text under these definitions? If not, give suggested_criticality.
{{criticality}}
4. deadline_stated: if the record has a deadline, is it stated in the email?
Verdict: "verified" if all hold; "needs_review" if the record is plausible but something is uncertain; "rejected" if the email does not support it (invented, or not an issue / not a positive at all).
agreement: 0 to 1, how much you agree with the record overall.`;

export async function livePrompt(name: 'extractor' | 'critic'): Promise<{ id: number | null; version: number; body: string }> {
	const r = await one<any>("select id, version, body from prompt_versions where name=$1 and status='live'", [name]);
	return r ? { id: r.id, version: r.version, body: r.body } : { id: null, version: 0, body: name === 'extractor' ? DEFAULT_EXTRACTOR : DEFAULT_CRITIC };
}

export async function taxonomyNames() {
	const depts = (await departments()).map((d) => d.name);
	const cats = (await topCategories()).map((c) => c.name);
	return { departments: [...depts, UNASSIGNED], categories: cats };
}

/** Fills the placeholders and appends the active few-shot examples. */
export async function renderSystem(body: string, opts: { fewShot?: boolean } = { fewShot: true }): Promise<string> {
	const s = await getSettings();
	const cats = await categories();
	const tops = cats.filter((c) => !c.parent_id);
	const depts = await departments();
	const glossary = await q<any>("select title, body from kb_entries where kind='glossary' and active order by title");
	const sops = await q<any>("select title, body from kb_entries where kind in ('sop','category_definition') and active order by kind, title");
	const map: Record<string, string> = {
		org: s.general.orgName,
		criticality: LEVELS.map((l) => `- ${l}: ${s.criticality.definitions[l].meaning} Examples: ${s.criticality.definitions[l].examples}`).join('\n'),
		categories: tops.map((c) => {
			const subs = cats.filter((x) => x.parent_id === c.id).map((x) => x.name);
			return `- ${c.name}${c.description ? `: ${c.description}` : ''}${subs.length ? ` (sub-categories: ${subs.join(', ')})` : ''}`;
		}).join('\n'),
		departments: depts.map((d) => `- ${d.name}`).join('\n'),
		unassigned: UNASSIGNED,
		working_types: '- positive_feedback: customer thanks or compliments\n- sla_met: on-time / SLA-met confirmation\n- resolved_confirmed: customer confirms an issue is resolved\n- clean_handling: a request handled cleanly and closed',
		glossary: glossary.map((g) => `- ${g.title}: ${g.body}`).join('\n') || '(none)',
		sops: sops.map((g) => `### ${g.title}\n${g.body}`).join('\n') || '(none)',
		vehicle_rules: 'trucks / units / tractors as TRK-<number> ("Unit #4512" → TRK-4512), trailers and reefers as TRL-<number> ("trailer 53012" → TRL-53012), a 17-character VIN as written',
	};
	let out = body.replace(/\{\{(\w+)\}\}/g, (_, k) => map[k] ?? '');
	if (opts.fewShot !== false) {
		const ex = await q<any>('select label, title, email, expected from few_shot_examples where active order by id limit 12');
		if (ex.length) {
			out += '\n\n## Examples (approved)\n' + ex.map((e, i) => `### Example ${i + 1} (${e.label}${e.title ? `: ${e.title}` : ''})\nEmail:\nSubject: ${e.email.subject || ''}\n${e.email.body || ''}\nExpected:\n${JSON.stringify(e.expected)}`).join('\n\n');
		}
	}
	return out;
}

export interface EmailForPrompt { subject: string; from: string; fromName?: string; mailbox: string; receivedAt: Date; body: string }
export interface ThreadMsg { from: string; at: Date; subject: string; body: string }

/** The user message: delimited blocks so the model (and the offline rules) can tell context from the new email. */
export function buildUserPrompt(o: { email: EmailForPrompt; thread: ThreadMsg[]; openIssues: any[]; entities: any; resolvedMemory: any[]; maxTokens: number }): string {
	const budget = Math.max(1000, o.maxTokens) * 4; // ~4 characters a token
	const newBlock = `<<EMAIL>>\nSubject: ${o.email.subject}\nFrom: ${o.email.fromName ? `${o.email.fromName} <${o.email.from}>` : o.email.from}\nMailbox: ${o.email.mailbox}\nDate: ${o.email.receivedAt.toISOString()}\n\n${o.email.body.slice(0, Math.floor(budget * 0.6))}\n<</EMAIL>>`;
	let room = budget - newBlock.length;
	const thread: string[] = [];
	for (const m of [...o.thread].reverse()) { // newest earlier message first, until the budget is used
		const t = `--- ${m.at.toISOString()} from ${m.from}\nSubject: ${m.subject}\n${m.body}`;
		if (t.length > room) { if (room > 400) thread.push(t.slice(0, room)); break; }
		thread.push(t);
		room -= t.length;
	}
	return [
		`<<THREAD>>\n${thread.reverse().join('\n') || '(no earlier messages)'}\n<</THREAD>>`,
		`<<OPEN_ISSUES>>\n${JSON.stringify(o.openIssues)}\n<</OPEN_ISSUES>>`,
		`<<ENTITIES>>\n${JSON.stringify(o.entities)}\n<</ENTITIES>>`,
		o.resolvedMemory.length ? `<<RESOLVED_SIMILAR>>\n${JSON.stringify(o.resolvedMemory)}\n<</RESOLVED_SIMILAR>>` : '',
		newBlock,
		'Record the issues and working-well signals for the NEW EMAIL (between <<EMAIL>> and <</EMAIL>>).',
	].filter(Boolean).join('\n\n');
}

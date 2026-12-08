/**
 * "Offline" model: keyword rules that return the same JSON as the real models. Used for demos without an API
 * key and in tests. It reads the blocks the prompt builder writes (<<EMAIL>>, <<OPEN_ISSUES>>, <<ENTITIES>>,
 * <<CANDIDATE>>). Evidence quotes are whole sentences copied from the email, so grounding behaves as in production.
 */
import { findVehicles } from '../vehicles';

const block = (p: string, name: string) => {
	const m = p.match(new RegExp(`<<${name}>>\\n?([\\s\\S]*?)\\n?<</${name}>>`));
	return m ? m[1] : '';
};
const jsonBlock = (p: string, name: string, d: any) => { try { return JSON.parse(block(p, name) || 'null') ?? d; } catch { return d; } };

interface Rule { re: RegExp; category: string; criticality: 'Critical' | 'High' | 'Medium' | 'Low'; department: string; action: string }
const RULES: Rule[] = [
	{ re: /\b(accident|injur|collision|overturn|fire)\w*/i, category: 'Accident / Damage / Theft', criticality: 'Critical', department: 'Safety & Compliance', action: 'Confirm driver safety, inform insurer and customer, arrange towing and recovery' },
	{ re: /\b(theft|stolen|pilfer|missing cartons?|seal broken|tamper)\w*/i, category: 'Accident / Damage / Theft', criticality: 'Critical', department: 'Safety & Compliance', action: 'File a police report, inform customer and insurer' },
	{ re: /\b(out of service|oos order|impounded|legal notice|lawsuit|court|citation|held at (the )?border|customs hold|secondary inspection|hos violations?|ELD violations?|limit exceeded)\b/i, category: 'Compliance / Legal / Regulatory', criticality: 'Critical', department: 'Safety & Compliance', action: 'Respond to the authority or border issue today' },
	{ re: /(?<!\bno\s(?:cargo\s)?)\b(damaged?|broken goods|wet cargo|shortage|short shipped|temperature excursion|above setpoint|out of temp)\b|\bactual \d+F for \d/i, category: 'Accident / Damage / Theft', criticality: 'High', department: 'Customer Service', action: 'Collect photos and survey report, raise claim' },
	{ re: /\b(terminate|termination|blacklist|escalat\w* to (our|my) (md|ceo|director|management))\b/i, category: 'Customer Complaint / Escalation', criticality: 'Critical', department: 'Customer Service', action: 'Senior call to the customer today' },
	{ re: /\b(breakdown|broke down|blown tire|flat tire|engine (failure|issue)|reefer (unit )?(failure|down)|stuck)\b/i, category: 'Breakdown / Vehicle Issue', criticality: 'High', department: 'Fleet Maintenance', action: 'Send road service or a replacement unit' },
	{ re: /\b(not (yet )?(reached|delivered|arrived)|delay(ed)?|late by|late delivery(?! exceptions)|hours late|missed (the )?(\w+ )?(pickup|appointment|delivery)|pickup missed|no truck showed|still waiting)\b/i, category: 'Delivery Delay', criticality: 'High', department: 'Operations', action: 'Share revised ETA with the customer and fix the cause' },
	{ re: /\b(payment (is )?(on hold|blocked|stopped)|overdue|outstanding|short paid|short pay|chargeback|dispute|wrong rate|cannot pay|can't pay)\b/i, category: 'Billing & Payment', criticality: 'High', department: 'Finance & Billing', action: 'Reconcile the invoice and reply to the customer' },
	{ re: /\b(invoice (query|mismatch|error)|wrong invoice|incorrect (rate|amount|invoice))\b/i, category: 'Billing & Payment', criticality: 'Medium', department: 'Finance & Billing', action: 'Check the invoice and send a corrected copy' },
	{ re: /\b(pod|proof of delivery|bol|bill of lading|paps|pars|carta porte|documents?|paperwork) (is |are )?(still )?(missing|not (received|shared|uploaded)|pending)\b/i, category: 'Documentation / POD', criticality: 'Medium', department: 'Operations', action: 'Collect and share the missing documents' },
	{ re: /\b(driver (was )?(rude|impaired|no.show|misbehav\w*|not reachable|unreachable)|unsafe driving|speeding|was rude|rude to|refused to follow)\b/i, category: 'Driver Behaviour', criticality: 'High', department: 'Operations', action: 'Speak to the driver and report back to the customer' },
	{ re: /\b(partner carrier|owner.operator|broker (did not|didn't)|carrier (did not|didn't|no.show)|vendor (did not|didn't)|vendor delay)\b/i, category: 'Vendor / Partner Carrier', criticality: 'Medium', department: 'Vendor Management', action: 'Follow up with the vendor and arrange a replacement' },
	{ re: /\b(complain\w*|unacceptable|very disappointed|not happy|poor service)\b/i, category: 'Customer Complaint / Escalation', criticality: 'High', department: 'Customer Service', action: 'Call the customer and agree a fix' },
];
const POSITIVE: { re: RegExp; type: string }[] = [
	{ re: /\b(confirm(ed)? (that )?(the )?(issue|problem|matter) (is|has been) (resolved|closed|sorted)|issue (is )?resolved,? thank)/i, type: 'resolved_confirmed' },
	{ re: /\b(delivered|reached|picked up) (on time|before time|ahead of schedule|within (the )?sla)\b/i, type: 'sla_met' },
	{ re: /\b(thank you|thanks|appreciate|well done|great job|excellent service|kudos)\b/i, type: 'positive_feedback' },
	{ re: /\b(handled (it )?(well|promptly|quickly)|quick (turnaround|response))\b/i, type: 'clean_handling' },
];

function sentences(body: string): string[] {
	return body.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 3);
}

function parseEmail(p: string) {
	const e = block(p, 'EMAIL');
	const subject = (e.match(/^Subject: (.*)$/m) || [])[1] || '';
	const from = (e.match(/^From: (.*)$/m) || [])[1] || '';
	const body = e.split(/\n\n/).slice(1).join('\n\n');
	return { subject, from, body };
}

export function offlineExtract(prompt: string) {
	const { subject, body } = parseEmail(prompt);
	const open: any[] = jsonBlock(prompt, 'OPEN_ISSUES', []);
	const ents = jsonBlock(prompt, 'ENTITIES', { customers: [], parties: [] });
	const text = `${subject}\n${body}`;
	const lower = text.toLowerCase();
	const findCustomer = () => {
		for (const c of ents.customers || []) for (const n of [c.name, ...(c.aliases || [])]) if (n && lower.includes(String(n).toLowerCase())) return c.name;
		const m = body.match(/\b(?:customer|client|consignee)\s*[:\-]\s*([A-Z][\w&.' ]{2,40}?)(?=[.,\n]|$)/);
		return m ? m[1].trim() : null;
	};
	const findParty = () => {
		for (const pt of ents.parties || []) for (const n of [pt.name, ...(pt.aliases || [])]) if (n && lower.includes(String(n).toLowerCase())) return { type: pt.type, name: pt.name };
		const m = body.match(/\bdriver\s+([A-Z][a-z]+(?: [A-Z][a-z]+)?)/);
		return m ? { type: 'driver', name: m[1] } : { type: 'unknown', name: null };
	};
	const vehicles = findVehicles(text);
	const cleanSubject = subject.replace(/^((re|fw|fwd)\s*:\s*)+/i, '').trim();
	const issues: any[] = [];
	const used = new Set<string>();
	for (const s of sentences(body)) {
		for (const r of RULES) {
			if (!r.re.test(s) || used.has(r.category)) continue;
			used.add(r.category);
			const followup = open.find((o) => o.same_thread && o.category === r.category) || open.find((o) => o.same_thread && open.filter((x) => x.same_thread).length === 1);
			const words = s.split(/\s+/).slice(0, 30).join(' ');
			issues.push({
				title: (used.size === 1 && cleanSubject ? cleanSubject : `${r.category}: ${s.split(/\s+/).slice(0, 8).join(' ')}`).slice(0, 90),
				summary: `${s.slice(0, 240)}`,
				category: r.category,
				sub_category: null,
				criticality: r.criticality,
				criticality_reason: `Matched "${(s.match(r.re) || [''])[0]}"`,
				department: r.department,
				customer: findCustomer(),
				vehicle_numbers: vehicles,
				responsible_party: findParty(),
				action_required: r.action,
				deadline_mentioned: null,
				evidence_quote: words,
				is_followup_of_existing_issue: followup ? String(followup.id) : null,
				confidence: 0.75,
			});
			break;
		}
	}
	const working: any[] = [];
	if (!issues.length) {
		for (const s of sentences(body)) {
			const pos = POSITIVE.find((x) => x.re.test(s));
			if (!pos || working.some((w) => w.type === pos.type)) continue;
			working.push({ type: pos.type, summary: s.slice(0, 160), department: 'Customer Service', customer: findCustomer(), vehicle_numbers: vehicles, evidence_quote: s.split(/\s+/).slice(0, 30).join(' '), confidence: 0.8 });
		}
		// "Thanks for the info" alone is politeness, not praise
		if (working.length === 1 && working[0].type === 'positive_feedback' && !/\b(appreciate|well done|great|excellent|kudos|thank you for (the )?(quick|prompt|on-?time|smooth))/i.test(body)) working.length = 0;
	}
	return { has_issue: issues.length > 0, issues, working };
}

export function offlineCritic(prompt: string) {
	const c = jsonBlock(prompt, 'CANDIDATE', {});
	const { body } = parseEmail(prompt);
	const quoteOk = !!c.evidence_quote && body.toLowerCase().replace(/\s+/g, ' ').includes(String(c.evidence_quote).toLowerCase().replace(/\s+/g, ' '));
	return {
		evidence_supported: quoteOk,
		entity_check_ok: true,
		criticality_justified: true,
		suggested_criticality: c.criticality || null,
		deadline_stated: c.deadline_mentioned ? /\b(today|tomorrow|by|before|\d{1,2}[/-]\d{1,2})\b/i.test(body) : true,
		verdict: quoteOk ? 'verified' : 'rejected',
		reason: quoteOk ? 'Evidence found in the email' : 'Evidence not in the email',
		agreement: quoteOk ? 0.85 : 0,
	};
}

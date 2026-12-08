/**
 * Grounding (§2.7) and verification (§2.8): every candidate issue and working-well record is checked before it
 * can reach a screen.
 *   1. The evidence quote must appear in the email (verbatim, ignoring case, spacing and quote styles).
 *   2. Customer, vehicles and responsible party must be named in the email and are resolved against the masters;
 *      anything not in the masters is "unverified" and flagged needs_entity_confirmation, never asserted.
 *   3. A stated deadline must be visible in the email.
 *   4. An independent critic (LLM, strict rubric) confirms evidence, entities, criticality and deadline.
 * Outcome: verified (shown), needs_review (review queue) or rejected (dropped and logged).
 */
import { q } from '../db';
import { getSettings, LEVELS, type Level } from '../settings';
import { normForMatch, words } from '../mail/text';
import { normaliseVehicle, isRegistration } from '../vehicles';
import { resolveCustomer, resolveVehicle, resolveParty, normName, type Resolved } from '../kb/entities';
import { aiJson, type CallContext } from '../ai/llm';
import { criticSchema, validateCritic, type CandidateIssue, type CandidateWorking, type CriticResult } from './schema';
import { livePrompt, renderSystem } from './prompts';

export function evidenceMatch(quote: string, source: string, minRatio = 0.9): { match: boolean; score: number } {
	const qn = normForMatch(quote).replace(/^["']|["']$/g, '');
	const sn = normForMatch(source);
	if (!qn) return { match: false, score: 0 };
	if (sn.includes(qn)) return { match: true, score: 1 };
	// quotes joined with "..." : every part must appear, in order
	const parts = qn.split(/\s*\.\.\.\s*/).filter((p) => p.length > 0);
	if (parts.length > 1) {
		let pos = 0;
		let ok = true;
		for (const p of parts) { const i = sn.indexOf(p, pos); if (i < 0) { ok = false; break; } pos = i + p.length; }
		if (ok) return { match: true, score: 1 };
	}
	// near-verbatim: longest run of the quote's words found in the source, as a share of the quote
	const qw = words(qn.replace(/[^\p{L}\p{N}\s]/gu, ' '));
	const sw = ` ${words(sn.replace(/[^\p{L}\p{N}\s]/gu, ' ')).join(' ')} `;
	let best = 0;
	for (let i = 0; i < qw.length; i++) {
		for (let j = qw.length; j > i + best; j--) {
			if (sw.includes(` ${qw.slice(i, j).join(' ')} `)) { best = j - i; break; }
		}
	}
	const score = qw.length ? best / qw.length : 0;
	return { match: score >= minRatio, score };
}

export interface GroundedEntities {
	customer: Resolved;
	vehicles: { reg: string; vehicle_id: number | null; verified: boolean }[];
	party: Resolved & { type: string };
	needsConfirmation: boolean;
	coverage: number;
	dropped: string[];
}

/** Resolves entities; anything not actually named in the email text is dropped as invented. */
export async function groundEntities(c: { customer: string | null; vehicle_numbers: string[]; responsible_party?: { type: string; name: string | null } }, emailText: string, sender: string, vehiclePatterns: string[]): Promise<GroundedEntities> {
	const textName = ` ${normName(emailText)} `;
	const textVeh = normaliseVehicle(emailText);
	const dropped: string[] = [];
	let custRaw = c.customer?.trim() || null;
	if (custRaw && !textName.includes(` ${normName(custRaw)} `) && normName(custRaw)) {
		const firstWord = normName(custRaw).split(' ')[0];
		if (!(firstWord.length >= 4 && textName.includes(` ${firstWord} `))) { dropped.push(`customer "${custRaw}" not named in the email`); custRaw = null; }
	}
	const customer = await resolveCustomer(custRaw, sender);
	const vehicles: GroundedEntities['vehicles'] = [];
	for (const raw of c.vehicle_numbers || []) {
		const n = normaliseVehicle(raw);
		if (!n) continue;
		if (!textVeh.includes(n)) { dropped.push(`vehicle ${n} not in the email`); continue; }
		if (!isRegistration(n, vehiclePatterns)) { dropped.push(`vehicle ${n} does not match the registration patterns`); continue; }
		if (vehicles.some((v) => v.reg === n)) continue;
		const r = await resolveVehicle(n);
		vehicles.push({ reg: n, vehicle_id: r.id, verified: r.verified });
	}
	let partyName = c.responsible_party?.name?.trim() || null;
	const partyType = c.responsible_party?.type || 'unknown';
	if (partyName && partyType !== 'department' && !textName.includes(` ${normName(partyName).split(' ')[0]} `)) { dropped.push(`party "${partyName}" not named in the email`); partyName = null; }
	const party = await resolveParty(partyName, partyType);
	const mentioned = (customer.raw || customer.verified ? 1 : 0) + vehicles.length + (party.raw ? 1 : 0);
	const verified = (customer.verified ? 1 : 0) + vehicles.filter((v) => v.verified).length + (party.verified ? 1 : 0);
	return {
		customer, vehicles, party,
		needsConfirmation: (!!customer.raw && !customer.verified) || vehicles.some((v) => !v.verified) || (!!party.raw && !party.verified),
		coverage: mentioned ? verified / mentioned : 1,
		dropped,
	};
}

export function deadlineVisible(deadline: string | null, text: string): boolean {
	if (!deadline) return true;
	const d = new Date(`${deadline.slice(0, 10)}T12:00:00Z`);
	if (isNaN(d.getTime())) return false;
	const t = text.toLowerCase();
	const day = d.getUTCDate();
	const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
	const mon = months[d.getUTCMonth()];
	return /\b(today|tonight|tomorrow|eod|end of (the )?day|by (mon|tue|wed|thu|fri|sat|sun)\w*|within \d+ ?(hours?|hrs?|days?))\b/.test(t)
		|| new RegExp(`\\b0?${day}(st|nd|rd|th)?[\\s/.-]*(${mon}\\w*|0?${d.getUTCMonth() + 1})\\b`).test(t)
		|| new RegExp(`\\b${mon}\\w*\\s+0?${day}\\b`).test(t)
		|| t.includes(deadline.slice(0, 10));
}

export interface Verdict { verdict: 'verified' | 'needs_review' | 'rejected'; reason: string; finalConfidence: number; critic: CriticResult | null; checks: Record<string, unknown>; criticality?: Level }

async function runCritic(kind: 'issue' | 'working', candidate: any, emailBlock: string, ctx?: CallContext): Promise<CriticResult | null> {
	const s = await getSettings();
	if (!s.grounding.criticEnabled) return null;
	const p = await livePrompt('critic');
	const system = await renderSystem(p.body, { fewShot: false });
	const prompt = `${emailBlock}\n\n<<CANDIDATE>>\n${JSON.stringify({ kind, ...candidate })}\n<</CANDIDATE>>\n\nCheck this ${kind === 'issue' ? 'issue' : 'working-well record'} against the email.`;
	for (let attempt = 0; attempt < 2; attempt++) {
		const r = await aiJson<CriticResult>({ purpose: 'critic', system, prompt, schema: criticSchema, model: s.ai.criticModel || undefined, maxTokens: 600, ctx });
		if (!validateCritic(r.data).length) return r.data;
	}
	return { evidence_supported: true, entity_check_ok: true, criticality_justified: true, suggested_criticality: null, deadline_stated: true, verdict: 'needs_review', reason: 'Critic output invalid twice', agreement: 0.5 };
}

export async function verifyIssue(c: CandidateIssue, g: GroundedEntities, source: { newText: string; emailBlock: string }, ctx?: CallContext): Promise<Verdict> {
	const s = await getSettings();
	const ev = evidenceMatch(c.evidence_quote, source.newText, s.grounding.evidenceMatchMin);
	const checks: Record<string, unknown> = { evidence_match: ev.match, evidence_score: +ev.score.toFixed(2), entity_coverage: +g.coverage.toFixed(2), needs_entity_confirmation: g.needsConfirmation, dropped_entities: g.dropped, deadline_visible: deadlineVisible(c.deadline_mentioned, source.newText) };
	if (!ev.match) return { verdict: 'rejected', reason: 'Evidence quote not found in the email (possible hallucination)', finalConfidence: 0, critic: null, checks };
	const critic = await runCritic('issue', { ...c, customer: g.customer.verified ? g.customer.name : g.customer.raw ? `${g.customer.raw} (unverified)` : null }, source.emailBlock, ctx);
	const conf = Math.max(0, Math.min(1, Number(c.confidence) || 0));
	const final = critic ? 0.5 * conf + 0.2 * g.coverage + 0.3 * critic.agreement : 0.7 * conf + 0.3 * g.coverage;
	let criticality: Level | undefined;
	if (critic && !critic.criticality_justified && critic.suggested_criticality && LEVELS.includes(critic.suggested_criticality as Level)) criticality = critic.suggested_criticality as Level;
	if (critic && (critic.verdict === 'rejected' || !critic.evidence_supported)) return { verdict: 'rejected', reason: `Critic: ${critic.reason}`, finalConfidence: final, critic, checks };
	const reasons: string[] = [];
	if (critic?.verdict === 'needs_review') reasons.push(`critic: ${critic.reason}`);
	if (critic && !critic.entity_check_ok) reasons.push('critic doubts the named entities');
	if (!checks.deadline_visible || (critic && !critic.deadline_stated)) reasons.push('deadline not visible in the email');
	if (final < s.analysis.confidenceThreshold) reasons.push(`confidence ${final.toFixed(2)} below ${s.analysis.confidenceThreshold}`);
	if (s.grounding.reviewUnverifiedEntities && g.needsConfirmation) reasons.push('unverified entity');
	return { verdict: reasons.length ? 'needs_review' : 'verified', reason: reasons.join('; ') || 'All checks passed', finalConfidence: final, critic, checks, criticality };
}

export async function verifyWorking(w: CandidateWorking, g: GroundedEntities, source: { newText: string; emailBlock: string }, ctx?: CallContext): Promise<Verdict> {
	const s = await getSettings();
	const ev = evidenceMatch(w.evidence_quote, source.newText, s.grounding.evidenceMatchMin);
	const checks: Record<string, unknown> = { evidence_match: ev.match, evidence_score: +ev.score.toFixed(2), entity_coverage: +g.coverage.toFixed(2), dropped_entities: g.dropped };
	if (!ev.match) return { verdict: 'rejected', reason: 'Evidence quote not found in the email (possible hallucination)', finalConfidence: 0, critic: null, checks };
	if (!s.working.enabledTypes.includes(w.type)) return { verdict: 'rejected', reason: `Working-well type ${w.type} is turned off`, finalConfidence: 0, critic: null, checks };
	const critic = await runCritic('working', w, source.emailBlock, ctx);
	const conf = Math.max(0, Math.min(1, Number(w.confidence) || 0));
	const final = critic ? 0.6 * conf + 0.4 * critic.agreement : conf;
	if (critic && (critic.verdict === 'rejected' || !critic.evidence_supported)) return { verdict: 'rejected', reason: `Critic: ${critic.reason}`, finalConfidence: final, critic, checks };
	const ok = final >= s.working.threshold && (!critic || critic.verdict === 'verified');
	return { verdict: ok ? 'verified' : 'needs_review', reason: ok ? 'All checks passed' : critic?.verdict === 'needs_review' ? `critic: ${critic.reason}` : `confidence ${final.toFixed(2)} below ${s.working.threshold}`, finalConfidence: final, critic, checks };
}

export async function recordVerification(emailId: number | null, kind: 'issue' | 'working', recordId: number | null, candidate: unknown, v: Verdict) {
	await q('insert into verification_results (email_id, record_kind, record_id, candidate, checks, critic, verdict, reason, final_confidence) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
		[emailId, kind, recordId, JSON.stringify(candidate), JSON.stringify(v.checks), v.critic ? JSON.stringify(v.critic) : null, v.verdict, v.reason, v.finalConfidence]);
}

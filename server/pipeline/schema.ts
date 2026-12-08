/**
 * The JSON the extractor must return (spec §2.3) and the critic's verdict (§2.8), as JSON Schema for the model
 * and as a strict validator for what comes back. Anything that fails validation is retried once, then logged
 * as analysis_failed.
 */
import { LEVELS, WORKING_TYPES } from '../settings';

export interface CandidateIssue {
	title: string;
	summary: string;
	category: string;
	sub_category: string | null;
	criticality: 'Critical' | 'High' | 'Medium' | 'Low';
	criticality_reason: string;
	department: string;
	customer: string | null;
	vehicle_numbers: string[];
	responsible_party: { type: 'employee' | 'driver' | 'vendor' | 'department' | 'unknown'; name: string | null };
	action_required: string;
	deadline_mentioned: string | null;
	evidence_quote: string;
	is_followup_of_existing_issue: string | null;
	confidence: number;
}
export interface CandidateWorking {
	type: 'positive_feedback' | 'sla_met' | 'resolved_confirmed' | 'clean_handling';
	summary: string;
	department: string;
	customer: string | null;
	vehicle_numbers: string[];
	evidence_quote: string;
	confidence: number;
}
export interface Extraction { has_issue: boolean; issues: CandidateIssue[]; working: CandidateWorking[] }

export function extractionSchema(categories: string[], departments: string[]) {
	const str = { type: 'string' };
	const nstr = { type: ['string', 'null'] };
	return {
		type: 'object',
		properties: {
			has_issue: { type: 'boolean' },
			issues: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						title: { type: 'string', description: 'short, specific, max 12 words' },
						summary: { type: 'string', description: '2-3 sentences: what is wrong, for whom, what is at stake' },
						category: { type: 'string', enum: categories },
						sub_category: nstr,
						criticality: { type: 'string', enum: LEVELS },
						criticality_reason: str,
						department: { type: 'string', enum: departments },
						customer: nstr,
						vehicle_numbers: { type: 'array', items: str },
						responsible_party: { type: 'object', properties: { type: { type: 'string', enum: ['employee', 'driver', 'vendor', 'department', 'unknown'] }, name: nstr }, required: ['type', 'name'] },
						action_required: str,
						deadline_mentioned: { type: ['string', 'null'], description: 'ISO date YYYY-MM-DD, only if stated' },
						evidence_quote: { type: 'string', description: 'verbatim excerpt from the new email, max 30 words' },
						is_followup_of_existing_issue: { type: ['string', 'null'], description: 'id of an open issue listed in the context, or null' },
						confidence: { type: 'number', minimum: 0, maximum: 1 },
					},
					required: ['title', 'summary', 'category', 'sub_category', 'criticality', 'criticality_reason', 'department', 'customer', 'vehicle_numbers', 'responsible_party', 'action_required', 'deadline_mentioned', 'evidence_quote', 'is_followup_of_existing_issue', 'confidence'],
				},
			},
			working: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						type: { type: 'string', enum: WORKING_TYPES },
						summary: str,
						department: { type: 'string', enum: departments },
						customer: nstr,
						vehicle_numbers: { type: 'array', items: str },
						evidence_quote: str,
						confidence: { type: 'number', minimum: 0, maximum: 1 },
					},
					required: ['type', 'summary', 'department', 'customer', 'vehicle_numbers', 'evidence_quote', 'confidence'],
				},
			},
		},
		required: ['has_issue', 'issues', 'working'],
	};
}

export const criticSchema = {
	type: 'object',
	properties: {
		evidence_supported: { type: 'boolean', description: 'the email really says what the record claims' },
		entity_check_ok: { type: 'boolean', description: 'named customer, vehicle, party appear in the email or are marked unverified' },
		criticality_justified: { type: 'boolean' },
		suggested_criticality: { type: ['string', 'null'], enum: [...LEVELS, null] },
		deadline_stated: { type: 'boolean', description: 'true if no deadline is claimed, or the claimed deadline is stated in the email' },
		verdict: { type: 'string', enum: ['verified', 'needs_review', 'rejected'] },
		reason: { type: 'string' },
		agreement: { type: 'number', minimum: 0, maximum: 1, description: 'how far you agree with the record overall' },
	},
	required: ['evidence_supported', 'entity_check_ok', 'criticality_justified', 'suggested_criticality', 'deadline_stated', 'verdict', 'reason', 'agreement'],
};
export interface CriticResult { evidence_supported: boolean; entity_check_ok: boolean; criticality_justified: boolean; suggested_criticality: string | null; deadline_stated: boolean; verdict: 'verified' | 'needs_review' | 'rejected'; reason: string; agreement: number }

/** Strict check of the extractor output. Returns a list of problems (empty = valid). */
export function validateExtraction(x: any, categories: string[], departments: string[]): string[] {
	const errs: string[] = [];
	const isStr = (v: any) => typeof v === 'string';
	const isNStr = (v: any) => v === null || typeof v === 'string';
	const isConf = (v: any) => typeof v === 'number' && v >= 0 && v <= 1;
	if (!x || typeof x !== 'object') return ['not an object'];
	if (typeof x.has_issue !== 'boolean') errs.push('has_issue must be boolean');
	if (!Array.isArray(x.issues)) errs.push('issues must be an array');
	if (!Array.isArray(x.working)) errs.push('working must be an array');
	(Array.isArray(x.issues) ? x.issues : []).forEach((i: any, n: number) => {
		const p = `issues[${n}]`;
		if (!i || typeof i !== 'object') { errs.push(`${p} not an object`); return; }
		for (const k of ['title', 'summary', 'criticality_reason', 'action_required', 'evidence_quote']) if (!isStr(i[k]) || !i[k].trim()) errs.push(`${p}.${k} missing`);
		if (!categories.includes(i.category)) errs.push(`${p}.category "${i.category}" not configured`);
		if (!departments.includes(i.department)) errs.push(`${p}.department "${i.department}" not configured`);
		if (!LEVELS.includes(i.criticality)) errs.push(`${p}.criticality invalid`);
		for (const k of ['sub_category', 'customer', 'deadline_mentioned', 'is_followup_of_existing_issue']) if (!isNStr(i[k] ?? null)) errs.push(`${p}.${k} must be string or null`);
		if (i.deadline_mentioned && !/^\d{4}-\d\d-\d\d/.test(i.deadline_mentioned)) errs.push(`${p}.deadline_mentioned not ISO`);
		if (!Array.isArray(i.vehicle_numbers) || !i.vehicle_numbers.every(isStr)) errs.push(`${p}.vehicle_numbers must be strings`);
		if (!i.responsible_party || !['employee', 'driver', 'vendor', 'department', 'unknown'].includes(i.responsible_party.type) || !isNStr(i.responsible_party.name ?? null)) errs.push(`${p}.responsible_party invalid`);
		if (!isConf(i.confidence)) errs.push(`${p}.confidence must be 0..1`);
		if (isStr(i.title) && i.title.split(/\s+/).length > 16) errs.push(`${p}.title longer than 12 words`);
	});
	(Array.isArray(x.working) ? x.working : []).forEach((w: any, n: number) => {
		const p = `working[${n}]`;
		if (!w || typeof w !== 'object') { errs.push(`${p} not an object`); return; }
		if (!WORKING_TYPES.includes(w.type)) errs.push(`${p}.type invalid`);
		for (const k of ['summary', 'evidence_quote']) if (!isStr(w[k]) || !w[k].trim()) errs.push(`${p}.${k} missing`);
		if (!departments.includes(w.department)) errs.push(`${p}.department "${w.department}" not configured`);
		if (!isNStr(w.customer ?? null)) errs.push(`${p}.customer must be string or null`);
		if (!Array.isArray(w.vehicle_numbers)) errs.push(`${p}.vehicle_numbers must be an array`);
		if (!isConf(w.confidence)) errs.push(`${p}.confidence must be 0..1`);
	});
	if (x.has_issue === true && Array.isArray(x.issues) && !x.issues.length) errs.push('has_issue true but no issues');
	return errs;
}

export function validateCritic(x: any): string[] {
	if (!x || typeof x !== 'object') return ['not an object'];
	const errs: string[] = [];
	for (const k of ['evidence_supported', 'entity_check_ok', 'criticality_justified', 'deadline_stated']) if (typeof x[k] !== 'boolean') errs.push(`${k} must be boolean`);
	if (!['verified', 'needs_review', 'rejected'].includes(x.verdict)) errs.push('verdict invalid');
	if (typeof x.agreement !== 'number' || x.agreement < 0 || x.agreement > 1) errs.push('agreement must be 0..1');
	return errs;
}

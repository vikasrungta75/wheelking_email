/**
 * Golden-set evaluation (§8, §11.5): runs a prompt version over the golden cases (synthetic or anonymised
 * emails with the expected issues and working-well types) and reports precision and recall. Used to compare a
 * draft prompt with the live one before publishing, and in CI (npm run eval).
 *
 * Matching: a predicted issue matches an expected one with the same category (each used once). Criticality
 * accuracy is measured on matched pairs. Working-well records match on type.
 */
import { q } from '../db';
import { aiJson } from '../ai/llm';
import { extractionSchema, validateExtraction, type Extraction } from '../pipeline/schema';
import { renderSystem, buildUserPrompt, taxonomyNames } from '../pipeline/prompts';
import { evidenceMatch } from '../pipeline/verify';

export interface GoldenCase { id?: number; name: string; email: { subject: string; from: string; body: string; mailbox?: string; thread?: { from: string; subject: string; body: string }[] }; expected: { has_issue: boolean; issues: { category: string; criticality?: string }[]; working: string[] } }

export interface EvalReport { cases: number; precision: number; recall: number; f1: number; criticalityAccuracy: number | null; workingPrecision: number | null; workingRecall: number | null; evidenceMatchRate: number | null; failures: number; details: any[]; promptVersion?: number | null; at: string }

export async function evaluate(promptBody: string, cases: GoldenCase[], onProgress?: (done: number) => void): Promise<EvalReport> {
	const system = await renderSystem(promptBody);
	const tax = await taxonomyNames();
	const schema = extractionSchema(tax.categories, tax.departments);
	let tp = 0, fp = 0, fn = 0, critOk = 0, critN = 0, wtp = 0, wfp = 0, wfn = 0, evOk = 0, evN = 0, failures = 0;
	const details: any[] = [];
	for (let n = 0; n < cases.length; n++) {
		const g = cases[n];
		let x: Extraction | null = null;
		try {
			const user = buildUserPrompt({
				email: { subject: g.email.subject, from: g.email.from, mailbox: g.email.mailbox || 'ops@example.com', receivedAt: new Date(), body: g.email.body },
				thread: (g.email.thread || []).map((t, i) => ({ from: t.from, subject: t.subject, body: t.body, at: new Date(Date.now() - (10 - i) * 3600_000) })),
				openIssues: [], entities: { customers: [], parties: [], vehicles: [] }, resolvedMemory: [], maxTokens: 6000,
			});
			const r = await aiJson<Extraction>({ purpose: 'eval', system, prompt: user, schema, maxTokens: 3000 });
			if (validateExtraction(r.data, tax.categories, tax.departments).length) throw new Error('invalid output');
			x = r.data;
		} catch (e: any) {
			failures++;
			details.push({ name: g.name, error: e.message });
			fn += g.expected.issues.length;
			wfn += g.expected.working.length;
			continue;
		}
		const remaining = [...g.expected.issues];
		const caseRes: any = { name: g.name, expected: g.expected, predicted: { issues: x.issues.map((i) => ({ category: i.category, criticality: i.criticality })), working: x.working.map((w) => w.type) }, misses: [] as string[], extras: [] as string[] };
		for (const p of x.issues) {
			evN++;
			if (evidenceMatch(p.evidence_quote, `${g.email.subject}\n${g.email.body}`).match) evOk++;
			const k = remaining.findIndex((e) => e.category === p.category);
			if (k >= 0) {
				tp++;
				if (remaining[k].criticality) { critN++; if (remaining[k].criticality === p.criticality) critOk++; }
				remaining.splice(k, 1);
			} else { fp++; caseRes.extras.push(p.category); }
		}
		fn += remaining.length;
		caseRes.misses.push(...remaining.map((e) => e.category));
		const wRemaining = [...g.expected.working];
		for (const w of x.working) {
			const k = wRemaining.indexOf(w.type);
			if (k >= 0) { wtp++; wRemaining.splice(k, 1); } else { wfp++; caseRes.extras.push(`working:${w.type}`); }
		}
		wfn += wRemaining.length;
		caseRes.misses.push(...wRemaining.map((w) => `working:${w}`));
		caseRes.pass = !caseRes.misses.length && !caseRes.extras.length;
		details.push(caseRes);
		onProgress?.(n + 1);
	}
	const div = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 1000 : null);
	const precision = div(tp, tp + fp) ?? 1;
	const recall = div(tp, tp + fn) ?? 1;
	return {
		cases: cases.length, precision, recall, f1: precision + recall ? Math.round((2 * precision * recall / (precision + recall)) * 1000) / 1000 : 0,
		criticalityAccuracy: div(critOk, critN), workingPrecision: div(wtp, wtp + wfp), workingRecall: div(wtp, wtp + wfn), evidenceMatchRate: div(evOk, evN), failures, details, at: new Date().toISOString(),
	};
}

export async function goldenCases(): Promise<GoldenCase[]> {
	return q<GoldenCase>('select id, name, email, expected from golden_cases where active order by id');
}

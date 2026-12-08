/**
 * Hallucination and accuracy health (§5.3, §11.4), admin-only: evidence-match rate, entity-resolution rate,
 * critic rejection rate, share needing entity confirmation, and share dismissed as false positive.
 */
import { q, one } from '../db';
import { getSettings } from '../settings';
import { now } from '../time';

export interface Metrics { days: number; candidates: number; evidenceMatchRate: number | null; entityResolutionRate: number | null; criticRejectionRate: number | null; entityConfirmationRate: number | null; falsePositiveRate: number | null; issues: number }

export async function qualityMetrics(days: number): Promise<Metrics> {
	const since = new Date(now().getTime() - days * 86400_000);
	const v = await one<any>(`select count(*)::int n,
		avg(case when (checks->>'evidence_match')::boolean then 1 else 0 end) ev,
		avg((checks->>'entity_coverage')::numeric) filter (where checks ? 'entity_coverage') ent,
		avg(case when verdict='rejected' and reason like 'Critic:%' then 1 else 0 end) filter (where critic is not null) crit
		from verification_results where at >= $1`, [since]);
	const i = await one<any>(`select count(*)::int n, avg(case when needs_entity_confirmation then 1 else 0 end) conf,
		avg(case when false_positive then 1 else 0 end) fp from issues where created_at >= $1 and not backfill`, [since]);
	const r = (x: any) => (x == null ? null : Math.round(Number(x) * 1000) / 1000);
	return { days, candidates: v.n, evidenceMatchRate: r(v.ev), entityResolutionRate: r(v.ent), criticRejectionRate: r(v.crit), entityConfirmationRate: r(i.conf), falsePositiveRate: r(i.fp), issues: i.n };
}

/** Which metrics are outside their thresholds (Settings → Grounding). */
export async function metricBreaches(m: Metrics) {
	const t = (await getSettings()).grounding.metricThresholds;
	const out: string[] = [];
	if (m.candidates >= 20) {
		if (m.evidenceMatchRate != null && m.evidenceMatchRate < t.evidenceMatchMin) out.push(`Evidence-match rate ${(m.evidenceMatchRate * 100).toFixed(0)}% is below ${(t.evidenceMatchMin * 100).toFixed(0)}%`);
		if (m.entityResolutionRate != null && m.entityResolutionRate < t.entityResolutionMin) out.push(`Entity-resolution rate ${(m.entityResolutionRate * 100).toFixed(0)}% is below ${(t.entityResolutionMin * 100).toFixed(0)}%`);
		if (m.criticRejectionRate != null && m.criticRejectionRate > t.criticRejectionMax) out.push(`Critic rejection rate ${(m.criticRejectionRate * 100).toFixed(0)}% is above ${(t.criticRejectionMax * 100).toFixed(0)}%`);
	}
	if (m.issues >= 20) {
		if (m.entityConfirmationRate != null && m.entityConfirmationRate > t.entityConfirmationMax) out.push(`${(m.entityConfirmationRate * 100).toFixed(0)}% of issues need entity confirmation (limit ${(t.entityConfirmationMax * 100).toFixed(0)}%)`);
		if (m.falsePositiveRate != null && m.falsePositiveRate > t.falsePositiveMax) out.push(`${(m.falsePositiveRate * 100).toFixed(0)}% dismissed as false positive (limit ${(t.falsePositiveMax * 100).toFixed(0)}%)`);
	}
	return out;
}

/** Daily check: one admin alert per breached metric per day. */
export async function checkMetricAlerts() {
	const m = await qualityMetrics(7);
	const breaches = await metricBreaches(m);
	const day = now().toISOString().slice(0, 10);
	for (const b of breaches) {
		await q(`insert into alerts (kind, dedupe_key, channels, recipients, status, error) values ('metric', $1, '{}', '{}', 'skipped', $2) on conflict do nothing`, [`metric:${day}:${b.split(' ')[0]}-${b.length}`, b]);
	}
	return breaches;
}

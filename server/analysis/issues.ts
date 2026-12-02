/**
 * Persistent issues: the same order, truck, trailer or T-Check reported by an exception report on several days.
 * This is where the value is: one late load appears in dozens of alert emails, so we count it once, with the
 * first and last day it was reported, how many days, and whether it is still being reported.
 */
import { q } from '../db';

export interface IssueFilter { from: string; to: string; category?: string; family?: string; team?: string; minDays?: number; openOnly?: boolean; q?: string; limit?: number }

export async function persistentIssues(f: IssueFilter) {
	const params: any[] = [f.from, f.to, f.minDays || 2];
	const where: string[] = ["r.day between $1::date and $2::date", 'r.entity_key is not null', "rf.kind = 'exception'", 'rf.enabled'];
	if (f.category) { params.push(f.category); where.push(`rf.category = $${params.length}`); }
	if (f.family) { params.push(f.family); where.push(`r.family_key = $${params.length}`); }
	if (f.team) { params.push(f.team); where.push(`r.team = $${params.length}`); }
	if (f.q) { params.push(`%${f.q}%`); where.push(`(r.entity_key ilike $${params.length} or r.cells::text ilike $${params.length})`); }
	params.push(f.limit || 300);
	const rows = await q<any>(`
		with fam_last as (
			select family_key, max(day) last_report_day from report_rows where day between $1::date and $2::date group by family_key
		), agg as (
			select r.family_key, r.entity_key, min(r.day) first_day, max(r.day) last_day, count(distinct r.day)::int days, count(*)::int hits,
				count(distinct r.day) filter (where r.day < $2::date - 1)::int days_before,
				(array_agg(r.cells order by r.sent_at desc))[1] last_cells,
				(array_agg(r.team order by r.sent_at desc) filter (where r.team is not null))[1] team,
				(array_agg(r.division order by r.sent_at desc) filter (where r.division is not null))[1] division,
				(array_agg(m.person order by r.sent_at desc) filter (where m.person is not null))[1] person
			from report_rows r join report_families rf on rf.key = r.family_key join messages m on m.id = r.message_id
			where ${where.join(' and ')}
			group by r.family_key, r.entity_key
			having count(distinct r.day) >= $3
		)
		select a.*, rf.name family_name, rf.category, rf.action_required, rf.alert, (a.last_day >= fl.last_report_day - 1) as open,
			(a.last_day - a.first_day + 1) span_days
		from agg a join report_families rf on rf.key = a.family_key join fam_last fl on fl.family_key = a.family_key
		${f.openOnly ? 'where a.last_day >= fl.last_report_day - 1' : ''}
		order by a.days desc, a.hits desc
		limit $${params.length}`, params);
	return rows;
}

/** Every report line about one order/truck/T-Check, across all report families. */
export async function entityTimeline(entity: string, from: string, to: string) {
	return q<any>(`select r.day, r.sent_at, r.family_key, rf.name family_name, rf.category, r.team, r.division, r.cells, r.message_id
		from report_rows r join report_families rf on rf.key=r.family_key
		where r.entity_key = $1 and r.day between $2::date and $3::date order by r.sent_at desc limit 500`, [entity, from, to]);
}

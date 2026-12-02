/**
 * Persistent issues, repeat offenders and how sticky each report is.
 *
 * Persistent issues: the same order, truck, trailer or T-Check reported by an exception report on several days.
 * One late load appears in dozens of alert emails, so each item is counted once, with the first and last day it
 * was reported, how many days, how many separate times it came back, and whether it is still being reported.
 *
 * Repeat offenders: the trucks, trailers, drivers, customers, locations, teams and dispatchers that keep turning
 * up, across every exception report.
 *
 * Reports marked "status list" (expected to list the same item every day, like idle trailers) are left out
 * unless asked for: an item on a status list is a state, not a repeated problem.
 */
import { q } from '../db';

export interface IssueFilter { from: string; to: string; category?: string; family?: string; team?: string; minDays?: number; openOnly?: boolean; q?: string; limit?: number; statusLists?: boolean }

export async function persistentIssues(f: IssueFilter) {
	const params: any[] = [f.from, f.to, f.minDays || 2];
	const where: string[] = ['r.day between $1::date and $2::date', 'r.entity_key is not null', "rf.kind = 'exception'", 'rf.enabled'];
	if (!f.statusLists && !f.family) where.push('not rf.status_list');
	if (f.category) { params.push(f.category); where.push(`rf.category = $${params.length}`); }
	if (f.family) { params.push(f.family); where.push(`r.family_key = $${params.length}`); }
	if (f.team) { params.push(f.team); where.push(`r.team = $${params.length}`); }
	if (f.q) { params.push(`%${f.q}%`); where.push(`(r.entity_key ilike $${params.length} or r.cells::text ilike $${params.length})`); }
	params.push(f.limit || 300);
	return q<any>(`
		with fam_last as (
			select family_key, max(day) last_report_day from report_rows where day between $1::date and $2::date group by family_key
		), days as (
			select r.family_key, r.entity_key, r.day, lag(r.day) over (partition by r.family_key, r.entity_key order by r.day) prev
			from (select distinct r.family_key, r.entity_key, r.day from report_rows r join report_families rf on rf.key = r.family_key where ${where.join(' and ')}) r
		), runs as (
			select family_key, entity_key, count(*) filter (where prev is null or day - prev > 1)::int comebacks from days group by 1,2
		), agg as (
			select r.family_key, r.entity_key, min(r.day) first_day, max(r.day) last_day, count(distinct r.day)::int days, count(*)::int hits,
				count(distinct r.day) filter (where r.day < $2::date - 1)::int days_before,
				(array_agg(r.cells order by r.sent_at desc))[1] last_cells,
				(array_agg(r.team order by r.sent_at desc) filter (where r.team is not null))[1] team,
				(array_agg(r.division order by r.sent_at desc) filter (where r.division is not null))[1] division,
				(array_agg(r.person order by r.sent_at desc) filter (where r.person is not null))[1] person,
				(array_agg(r.customer order by r.sent_at desc) filter (where r.customer is not null))[1] customer,
				(array_agg(r.truck order by r.sent_at desc) filter (where r.truck is not null))[1] truck,
				(array_agg(r.driver order by r.sent_at desc) filter (where r.driver is not null))[1] driver
			from report_rows r join report_families rf on rf.key = r.family_key
			where ${where.join(' and ')}
			group by r.family_key, r.entity_key
			having count(distinct r.day) >= $3
		)
		select a.*, coalesce(ru.comebacks, 1) comebacks, rf.name family_name, rf.category, rf.action_required, rf.alert, rf.status_list, rf.stuck_days,
			(a.last_day >= fl.last_report_day - 1) as open, (a.last_day - a.first_day + 1) span_days
		from agg a join report_families rf on rf.key = a.family_key join fam_last fl on fl.family_key = a.family_key
		left join runs ru on ru.family_key = a.family_key and ru.entity_key = a.entity_key
		${f.openOnly ? 'where a.last_day >= fl.last_report_day - 1' : ''}
		order by a.days desc, a.hits desc
		limit $${params.length}`, params);
}

/** Every report line about one order/truck/T-Check, across all report families (matched on the item and on the truck, trailer, driver and customer columns). */
export async function entityTimeline(entity: string, from: string, to: string, dim?: string) {
	const col = dim && DIMENSIONS[dim] ? DIMENSIONS[dim].sql : 'r.entity_key';
	return q<any>(`select r.day, r.sent_at, r.family_key, rf.name family_name, rf.category, r.team, r.division, r.person, r.cells, r.message_id, r.source
		from report_rows r join report_families rf on rf.key=r.family_key
		where ${col} = $1 and r.day between $2::date and $3::date order by r.sent_at desc limit 500`, [entity, from, to]);
}

export const DIMENSIONS: Record<string, { label: string; sql: string }> = {
	truck: { label: 'Trucks', sql: 'r.truck' },
	trailer: { label: 'Trailers', sql: 'r.trailer' },
	driver: { label: 'Drivers', sql: 'r.driver' },
	customer: { label: 'Customers', sql: 'r.customer' },
	location: { label: 'Locations', sql: 'r.location' },
	team: { label: 'Teams', sql: 'r.team' },
	person: { label: 'Dispatchers and people', sql: 'r.person' },
};

export interface OffenderFilter { from: string; to: string; dim: string; category?: string; family?: string; statusLists?: boolean; minDays?: number; limit?: number; q?: string }

/** The trucks, drivers, customers … that turn up most: on how many days, in how many reports, and the trend. */
export async function repeatOffenders(f: OffenderFilter) {
	const d = DIMENSIONS[f.dim] || DIMENSIONS.truck;
	const params: any[] = [f.from, f.to, f.minDays || 2];
	const where = ['r.day between $1::date and $2::date', `${d.sql} is not null`, "rf.kind = 'exception'", 'rf.enabled'];
	if (!f.statusLists) where.push('not rf.status_list');
	if (f.category) { params.push(f.category); where.push(`rf.category = $${params.length}`); }
	if (f.family) { params.push(f.family); where.push(`r.family_key = $${params.length}`); }
	if (f.q) { params.push(`%${f.q}%`); where.push(`${d.sql} ilike $${params.length}`); }
	params.push(f.limit || 200);
	const rows = await q<any>(`
		with base as (
			select ${d.sql} as value, r.day, r.family_key, rf.name, rf.category, r.entity_key, r.team, r.person
			from report_rows r join report_families rf on rf.key = r.family_key where ${where.join(' and ')}
		), agg as (
			select value, count(distinct day)::int days, count(distinct family_key)::int reports, count(distinct family_key || '|' || coalesce(entity_key, ''))::int items,
				count(*)::int lines, min(day) first_day, max(day) last_day,
				count(distinct day) filter (where day > $2::date - 7)::int last7,
				count(distinct day) filter (where day <= $2::date - 7 and day > $2::date - 14)::int prev7,
				count(*) filter (where day > $2::date - 7)::int lines_last7,
				count(*) filter (where day <= $2::date - 7 and day > $2::date - 14)::int lines_prev7,
				(array_agg(team order by day desc) filter (where team is not null))[1] team,
				(array_agg(person order by day desc) filter (where person is not null))[1] person
			from base group by value having count(distinct day) >= $3
		), top as (
			select value, jsonb_agg(jsonb_build_object('key', family_key, 'name', name, 'category', category, 'lines', n) order by n desc) reports_list
			from (select value, family_key, name, category, count(*)::int n from base group by 1,2,3,4) x group by value
		)
		select a.*, t.reports_list, (a.last_day >= $2::date - 1) as open
		from agg a left join top t on t.value = a.value
		order by a.days desc, a.reports desc, a.lines desc limit $${params.length}`, params);
	return rows.map((r) => ({ ...r, reports_list: (r.reports_list || []).slice(0, 6), trend: r.lines_last7 > r.lines_prev7 * 1.25 && r.lines_last7 - r.lines_prev7 >= 3 ? 'up' : r.lines_last7 < r.lines_prev7 * 0.75 && r.lines_prev7 - r.lines_last7 >= 3 ? 'down' : 'flat' }));
}

/** For each exception report: how many items, how many keep coming back, how long they stay. */
export async function reportStickiness(from: string, to: string, statusLists = false) {
	return q<any>(`
		with items as (
			select r.family_key, r.entity_key, count(distinct r.day)::int days, max(r.day) last_day
			from report_rows r join report_families rf on rf.key = r.family_key
			where r.day between $1::date and $2::date and r.entity_key is not null and rf.kind = 'exception' and rf.enabled ${statusLists ? '' : 'and not rf.status_list'}
			group by 1,2
		), fl as (select family_key, max(day) last_report_day from report_rows where day between $1::date and $2::date group by 1)
		select i.family_key, rf.name, rf.category, rf.status_list, rf.stuck_days, count(*)::int items,
			count(*) filter (where i.days >= 2)::int repeated, round(100.0 * count(*) filter (where i.days >= 2) / count(*))::int repeat_pct,
			count(*) filter (where i.days >= 7)::int over7, count(*) filter (where i.days >= 14)::int over14, count(*) filter (where i.days >= 30)::int over30,
			round(avg(i.days)::numeric, 1)::float avg_days, max(i.days)::int max_days,
			count(*) filter (where i.last_day >= fl.last_report_day - 1)::int open,
			count(*) filter (where i.last_day >= fl.last_report_day - 1 and i.days >= 7)::int open_over7
		from items i join report_families rf on rf.key = i.family_key join fl on fl.family_key = i.family_key
		group by 1,2,3,4,5 order by over7 desc, repeated desc`, [from, to]);
}

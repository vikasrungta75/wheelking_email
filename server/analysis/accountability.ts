/**
 * Accountability (skills S06, S07 and S18 in Knowledge & Skills):
 *   scorecard   for each person named in a report (dispatcher, planner, coordinator): lines, days on the report,
 *               open items, oldest open item, last 7 days against the 7 before, new to the report, team
 *   responses   replies from people to report emails, against the emails that asked for a response, and how
 *               long items take to drop off their report
 *   people      the staff directory that ties names and addresses in the reports to a role, team and manager
 */
import { q } from '../db';

const norm = (s: string) => s.toLowerCase().replace(/\.+$/, '').replace(/\s+/g, ' ').trim();
export const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\.+$/, '');

/** People directory with aliases, keyed by normalised name and email. */
export async function directory() {
	const people = await q<any>('select * from people order by name');
	const byName = new Map<string, any>();
	for (const p of people) {
		byName.set(norm(p.name), p);
		for (const a of p.aliases || []) byName.set(norm(a), p);
		if (p.email) byName.set(norm(p.email), p);
	}
	return { people, find: (name: string | null | undefined) => (name ? byName.get(norm(name)) || null : null) };
}

const SHARED = /^(m&mregular|wkregularshift|team\s*\d*|afterhours|m&m regular|wk regular)/i;

export interface ScoreFilter { from: string; to: string; family?: string; team?: string; person?: string }

/** One line per person and report, plus a summary per person. Names are matched without regard to case. */
export async function scorecard(f: ScoreFilter) {
	const params: any[] = [f.from, f.to];
	const extra: string[] = [];
	if (f.family) { params.push(f.family); extra.push(`and r.family_key = $${params.length}`); }
	if (f.person) { params.push(norm(f.person)); extra.push(`and lower(regexp_replace(trim(r.person), '\\.+$', '')) = $${params.length}`); }
	const rows = await q<any>(`
		with base as (
			select lower(regexp_replace(trim(r.person), '\\.+$', '')) pkey, r.person, r.family_key, r.entity_key, r.day
			from report_rows r join report_families rf on rf.key=r.family_key
			where r.day between $1::date and $2::date and r.person is not null and r.person <> '' and rf.kind='exception' and rf.enabled and not rf.status_list ${extra.join(' ')}
		), fl as (select family_key, max(day) last_day from report_rows where day between $1::date and $2::date group by 1),
		items as (
			select pkey, family_key, entity_key, min(day) first_day, max(day) last_day, count(distinct day)::int days from base where entity_key is not null group by 1,2,3
		), it as (
			select i.pkey, i.family_key, count(*)::int items,
				count(*) filter (where i.last_day >= fl.last_day - 1)::int open_items,
				max(case when i.last_day >= fl.last_day - 1 then ($2::date - i.first_day) + 1 end)::int oldest_open_days,
				round(avg(i.days)::numeric, 1)::float avg_days
			from items i join fl on fl.family_key=i.family_key group by 1,2
		), agg as (
			select pkey, family_key, (array_agg(person order by day desc))[1] person, count(*)::int lines, count(distinct day)::int days,
				count(*) filter (where day > $2::date - 7)::int lines_last7, count(*) filter (where day <= $2::date - 7 and day > $2::date - 14)::int lines_prev7,
				min(day)::text first_day, max(day)::text last_day
			from base group by 1,2
		), ever as (
			select lower(regexp_replace(trim(person), '\\.+$', '')) pkey, family_key, min(day)::text first_ever from report_rows where person is not null group by 1,2
		)
		select a.*, rf.name family_name, rf.category, coalesce(it.items, 0) items, coalesce(it.open_items, 0) open_items, it.oldest_open_days, it.avg_days, e.first_ever
		from agg a join report_families rf on rf.key=a.family_key left join it on it.pkey=a.pkey and it.family_key=a.family_key
		left join ever e on e.pkey=a.pkey and e.family_key=a.family_key
		order by a.lines desc`, params);
	const dir = await directory();
	const lines = rows.map((r) => {
		const p = dir.find(r.person);
		const shared = SHARED.test(r.pkey);
		const newTo = r.first_ever >= new Date(new Date(f.to).getTime() - 13 * 86400_000).toISOString().slice(0, 10);
		const trend = r.lines_last7 > r.lines_prev7 * 1.25 && r.lines_last7 - r.lines_prev7 >= 5 ? 'up' : r.lines_last7 < r.lines_prev7 * 0.75 && r.lines_prev7 - r.lines_last7 >= 5 ? 'down' : 'flat';
		return { ...r, name: p?.name || titleCase(r.person), team: p?.team || '', role: p?.role || '', manager: p?.manager || '', active: p ? p.active : null, in_directory: !!p, shared, new_to_report: newTo, trend };
	});
	const teamFilter = f.team ? lines.filter((l) => (l.team || '').toLowerCase() === f.team!.toLowerCase()) : lines;
	// rank within each report over the last 7 days and the 7 before: top 3 in both = "top_repeat"
	const byFam = new Map<string, any[]>();
	for (const l of teamFilter) if (!l.shared) byFam.set(l.family_key, [...(byFam.get(l.family_key) || []), l]);
	for (const list of byFam.values()) {
		const r7 = [...list].sort((a, b) => b.lines_last7 - a.lines_last7).filter((x) => x.lines_last7 > 0).slice(0, 3).map((x) => x.pkey);
		const p7 = [...list].sort((a, b) => b.lines_prev7 - a.lines_prev7).filter((x) => x.lines_prev7 > 0).slice(0, 3).map((x) => x.pkey);
		for (const x of list) x.top_repeat = r7.includes(x.pkey) && p7.includes(x.pkey);
	}
	const people = new Map<string, any>();
	for (const l of teamFilter) {
		const p = people.get(l.pkey) || { pkey: l.pkey, name: l.name, team: l.team, role: l.role, in_directory: l.in_directory, active: l.active, shared: l.shared, reports: 0, lines: 0, open_items: 0, oldest_open_days: 0, lines_last7: 0, lines_prev7: 0, top_repeat: [] as string[], new_to: [] as string[], worst: '' as string, worst_open: -1 };
		p.reports++; p.lines += l.lines; p.open_items += l.open_items; p.lines_last7 += l.lines_last7; p.lines_prev7 += l.lines_prev7;
		p.oldest_open_days = Math.max(p.oldest_open_days, l.oldest_open_days || 0);
		if (l.top_repeat) p.top_repeat.push(l.family_name);
		if (l.new_to_report && l.lines >= 20) p.new_to.push(l.family_name);
		if (l.open_items > p.worst_open) { p.worst = l.family_name; p.worst_open = l.open_items; }
		people.set(l.pkey, p);
	}
	const summary = [...people.values()].map((p) => ({ ...p, trend: p.lines_last7 > p.lines_prev7 * 1.25 && p.lines_last7 - p.lines_prev7 >= 5 ? 'up' : p.lines_last7 < p.lines_prev7 * 0.75 && p.lines_prev7 - p.lines_last7 >= 5 ? 'down' : 'flat' }))
		.sort((a, b) => b.open_items - a.open_items || b.lines - a.lines);
	const improved = summary.filter((p) => !p.shared && p.lines_prev7 >= 10 && p.lines_last7 <= p.lines_prev7 * 0.5).slice(0, 5);
	return { from: f.from, to: f.to, people: summary, lines: teamFilter, top_repeat: summary.filter((p) => p.top_repeat.length), improved, not_in_directory: summary.filter((p) => !p.in_directory && !p.shared).length };
}

/** Replies to report emails, against the emails that asked for a response; and how long items stay on each report. */
export async function responses(from: string, to: string, tz: string) {
	const per = await q<any>(`
		with req as (select family_key, count(*)::int asked from messages where is_system and family_key is not null and subject ~* 'response\\s*requir'
			and date(sent_at at time zone $3) between $1::date and $2::date group by 1),
		rep as (select family_key, count(*)::int replies, count(distinct address)::int repliers, max(at) last_reply from mail_events where kind='reply' and family_key is not null
			and date(at at time zone $3) between $1::date and $2::date group by 1)
		select rf.key family_key, rf.name, rf.category, coalesce(req.asked, 0) asked, coalesce(rep.replies, 0) replies, coalesce(rep.repliers, 0) repliers, rep.last_reply,
			case when coalesce(req.asked, 0) > 0 then round(1000.0 * coalesce(rep.replies, 0) / req.asked)::float / 10 end rate_pct
		from report_families rf left join req on req.family_key=rf.key left join rep on rep.family_key=rf.key
		where coalesce(req.asked, 0) + coalesce(rep.replies, 0) > 0 order by asked desc`, [from, to, tz]);
	const resolution = await q<any>(`
		with fl as (select family_key, max(day) last_day from report_rows where day between $1::date and $2::date group by 1),
		i as (select r.family_key, r.entity_key, min(r.day) first_day, max(r.day) last_day from report_rows r join report_families rf on rf.key=r.family_key
			where r.day between $1::date and $2::date and r.entity_key is not null and rf.kind='exception' and not rf.status_list group by 1,2)
		select i.family_key, count(*) filter (where i.last_day < fl.last_day - 1)::int resolved, count(*) filter (where i.last_day >= fl.last_day - 1)::int still_open,
			percentile_cont(0.5) within group (order by (i.last_day - i.first_day + 1)) filter (where i.last_day < fl.last_day - 1)::float median_days_to_resolve
		from i join fl on fl.family_key=i.family_key group by 1`, [from, to]);
	const rm = new Map(resolution.map((r) => [r.family_key, r]));
	const recent = await q<any>(`select e.at, e.address, e.subject, rf.name family_name, p.name from mail_events e left join report_families rf on rf.key=e.family_key
		left join people p on lower(p.email)=e.address where e.kind='reply' and date(e.at at time zone $3) between $1::date and $2::date order by e.at desc limit 50`, [from, to, tz]);
	const repliers = await q<any>(`select e.address, p.name, count(*)::int replies, count(distinct e.family_key)::int reports, max(e.at) last_at from mail_events e
		left join people p on lower(p.email)=e.address where e.kind='reply' and date(e.at at time zone $3) between $1::date and $2::date group by 1,2 order by 3 desc limit 20`, [from, to, tz]);
	const reports = per.map((p) => ({ ...p, ...(rm.get(p.family_key) || { resolved: 0, still_open: 0, median_days_to_resolve: null }) }));
	const asked = reports.reduce((s, r) => s + r.asked, 0);
	const replies = reports.reduce((s, r) => s + r.replies, 0);
	return { from, to, asked, replies, rate_pct: asked ? Math.round(1000 * replies / asked) / 10 : null, reports, recent, repliers };
}

/** Names in the reports that are not yet in the directory, most lines first (to add them in one click). */
export async function unknownPeople(from: string, to: string) {
	const dir = await directory();
	const rows = await q<any>(`select lower(regexp_replace(trim(person), '\\.+$', '')) pkey, (array_agg(person))[1] person, count(*)::int lines, count(distinct family_key)::int reports, max(day)::text last_day,
			(array_agg(distinct team) filter (where team is not null))[1:3] teams
		from report_rows where day between $1::date and $2::date and person is not null and person <> '' group by 1 order by 3 desc limit 300`, [from, to]);
	return rows.filter((r) => !dir.find(r.person) && !SHARED.test(r.pkey)).map((r) => ({ ...r, name: titleCase(r.person) }));
}

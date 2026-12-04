/**
 * Business health (skills S08, S10 to S17 and the department health reports in Knowledge & Skills):
 *   customers   late loads and waiting time by customer, and on-time % from the daily on-time report
 *   detention   long waits above the free time: possible detention not billed
 *   yard        trucks out of the yard without a trip: alert levels reached, repeat and rare trucks
 *   pipeline    money and work stuck between delivery and invoice, by stage, week by week
 *   drift       reports whose level has moved for weeks (slow climbs that never spike)
 *   departments each report group's health, and a written health report per department
 */
import { q } from '../db';
import { getSettings } from '../settings';
import { aiText } from '../ai/llm';
import { contextFor } from '../kb/kb';
import { CATEGORIES } from './categories';
import { persistentIssues } from './issues';
import { scorecard } from './accountability';
import { heartbeat, robots, dataQuality } from './health';
import { dataNow } from './alerts';
import { localDay } from '../mail/ingest';

const addDays = (day: string, k: number) => new Date(new Date(`${day}T12:00:00Z`).getTime() + k * 86400_000).toISOString().slice(0, 10);

/** Reports keep arriving all day, so "today" is not complete: figures that compare days use the day before it. */
export async function completeDay(to: string) {
	const tz = (await getSettings()).general.timezone;
	return to >= localDay(await dataNow(), tz) ? addDays(to, -1) : to;
}
/** "5 hrs  59 mins" → 5.98 */
export const HOURS_SQL = (col: string) => `(coalesce(substring(${col} from '(\\d+)\\s*hr')::numeric, 0) + coalesce(substring(${col} from '(\\d+)\\s*min')::numeric, 0) / 60)`;

/** Late loads and waiting time by customer; on-time % by month from the daily on-time report. */
export async function customers(from: string, to: string) {
	const s = await getSettings();
	const drop = s.alerts.dropTrailerCustomers.map((x) => x.toLowerCase());
	const rows = await q<any>(`
		with b as (
			select r.customer, r.day, rf.name, r.entity_key,
				case when rf.name ~* 'waiting time alert' then ${HOURS_SQL("r.cells->>'Time Since Event Started'")} end wait_h,
				rf.name ~* 'late loads for delivery' late_del, rf.name ~* 'late loads for pickup' late_pick, rf.name ~* 'waiting time alert' waiting,
				coalesce(r.cells->>'Error', '') ~* 'not available|not found' eta_missing
			from report_rows r join report_families rf on rf.key=r.family_key
			where r.day between $1::date and $2::date and r.customer is not null and rf.category='service')
		select customer, count(*) filter (where late_del)::int late_delivery_lines, count(*) filter (where late_pick)::int late_pickup_lines,
			count(*) filter (where waiting)::int waiting_lines, count(distinct entity_key) filter (where waiting)::int waiting_orders,
			percentile_cont(0.5) within group (order by wait_h) filter (where wait_h is not null)::float median_wait_h, max(wait_h)::float max_wait_h,
			count(*) filter (where eta_missing)::int eta_missing_lines,
			count(*) filter (where day > $2::date - 7)::int lines_last7, count(*) filter (where day <= $2::date - 7 and day > $2::date - 14)::int lines_prev7
		from b group by 1 order by (count(*) filter (where late_del) + count(*) filter (where waiting)) desc limit 60`, [from, to]);
	const list = rows.map((r) => ({ ...r, drop_trailer: drop.includes(String(r.customer).toLowerCase()),
		trend: r.lines_last7 > r.lines_prev7 * 1.25 && r.lines_last7 - r.lines_prev7 >= 10 ? 'up' : r.lines_last7 < r.lines_prev7 * 0.75 && r.lines_prev7 - r.lines_last7 >= 10 ? 'down' : 'flat' }));
	return { from, to, customers: list, at_risk: list.filter((c) => c.trend === 'up' && !c.drop_trailer).slice(0, 8), otp: await onTime(addDays(to, -364) < from ? addDays(to, -364) : from, to) };
}

/** On-time % by month from the totals line of "Daily On Time Performance" (Team 1 loads in the sample). */
export async function onTime(from: string, to: string) {
	return q<any>(`
		with first as (
			select distinct on (r.message_id) r.day, r.cells from report_rows r join report_families rf on rf.key=r.family_key
			where rf.key ~* '^Daily On Time Performance' and r.day between $1::date and $2::date and r.cells->>'All Pickup' ~ '^\\d+$' order by r.message_id, r.id)
		select to_char(day, 'YYYY-MM') as month, sum((cells->>'All Pickup')::int)::int pickups, sum((cells->>'Late Pickup')::int)::int late_pickups,
			sum(coalesce(nullif(cells->>'All Delivery','')::int, 0))::int deliveries, sum(coalesce(nullif(substring(cells->>'Late Delivery' from '^\\d+'),'')::int, 0))::int late_deliveries
		from first group by 1 order by 1`, [from, to]).then((rows) => rows.map((r) => ({ ...r,
		pickup_pct: r.pickups ? Math.round(1000 * (1 - r.late_pickups / r.pickups)) / 10 : null,
		delivery_pct: r.deliveries ? Math.round(1000 * (1 - r.late_deliveries / r.deliveries)) / 10 : null })));
}

/** Orders whose longest wait was above the free time: possible detention to bill (to be confirmed by Finance). */
export async function detention(from: string, to: string) {
	const s = await getSettings();
	const free = s.alerts.freeTimeHours;
	const drop = s.alerts.dropTrailerCustomers.map((x) => x.toLowerCase());
	const orders = await q<any>(`
		select r.customer, r.entity_key order_no, max(${HOURS_SQL("r.cells->>'Time Since Event Started'")})::float max_wait_h, min(r.day)::text first_day, max(r.day)::text last_day,
			(array_agg(r.cells->>'Type' order by r.sent_at desc))[1] stop_type, (array_agg(r.division order by r.sent_at desc))[1] division, (array_agg(r.team order by r.sent_at desc))[1] team
		from report_rows r join report_families rf on rf.key=r.family_key
		where rf.name ~* 'waiting time alert' and r.day between $1::date and $2::date and r.entity_key is not null
		group by 1,2 having max(${HOURS_SQL("r.cells->>'Time Since Event Started'")}) > $3 order by 3 desc limit 3000`, [from, to, free]);
	const live = orders.filter((o) => !drop.includes(String(o.customer || '').toLowerCase()));
	const byCustomer = new Map<string, any>();
	for (const o of live) {
		const c = byCustomer.get(o.customer) || { customer: o.customer, orders: 0, hours_over: 0, worst: [] as any[] };
		c.orders++; c.hours_over += o.max_wait_h - free; if (c.worst.length < 5) c.worst.push({ order_no: o.order_no, hours: Math.round(o.max_wait_h * 10) / 10 });
		byCustomer.set(o.customer, c);
	}
	const tonu = await q<any>(`select r.day::text as day, r.entity_key, r.cells from report_rows r join report_families rf on rf.key=r.family_key where rf.name ~* 'tonu' and r.day between $1::date and $2::date order by r.day desc limit 200`, [from, to]);
	return { from, to, free_hours: free, total_orders: live.length, orders: live.slice(0, 300), excluded_drop_trailer: orders.length - live.length,
		customers: [...byCustomer.values()].map((c) => ({ ...c, hours_over: Math.round(c.hours_over) })).sort((a, b) => b.hours_over - a.hours_over), tonu };
}

/** Trucks out of the yard without a trip: highest alert level reached per truck and day, repeat and rare trucks. */
export async function yard(from: string, to: string) {
	const s = await getSettings();
	const allowed = s.alerts.yardAllowedCategories.map((x) => x.toLowerCase());
	const tz = s.general.timezone;
	const days = await q<any>(`
		select r.day::text as day, coalesce(r.truck, r.entity_key) truck, max(m.alert_level)::int as level, (array_agg(r.cells->>'Category'))[1] category, (array_agg(r.location) filter (where r.location is not null))[1] yard,
			min(extract(hour from m.sent_at at time zone $3))::int first_hour
		from report_rows r join report_families rf on rf.key=r.family_key left join messages m on m.id=r.message_id
		where rf.name ~* 'out of yard without trip' and r.day between $1::date and $2::date group by 1,2`, [from, to, tz]);
	const isAllowed = (c: string | null) => !!c && allowed.some((a) => c.toLowerCase().includes(a));
	const sec = days.filter((d) => !isAllowed(d.category));
	const levels = [1, 2, 3].map((l) => ({ level: l, truck_days: sec.filter((d) => (d.level || 1) === l).length }));
	const trucks = new Map<string, any>();
	for (const d of days) {
		const t = trucks.get(d.truck) || { truck: d.truck, category: d.category, days: 0, level3_days: 0, last_day: d.day, allowed: isAllowed(d.category), yards: new Set<string>() };
		t.days++; if ((d.level || 1) >= 3) t.level3_days++; if (d.day > t.last_day) t.last_day = d.day; if (d.yard) t.yards.add(d.yard);
		trucks.set(d.truck, t);
	}
	const prior = await q<any>(`select distinct coalesce(r.truck, r.entity_key) truck from report_rows r join report_families rf on rf.key=r.family_key
		where rf.name ~* 'out of yard without trip' and r.day between $1::date - 30 and $1::date - 1`, [addDays(to, -1)]);
	const seenBefore = new Set(prior.map((p) => p.truck));
	const rare = days.filter((d) => d.day >= addDays(to, -1) && !seenBefore.has(d.truck) && !isAllowed(d.category))
		.map((d) => ({ ...d, night: d.first_hour >= 22 || d.first_hour < 5 }));
	const byCategory = new Map<string, number>();
	for (const d of days) byCategory.set(d.category || 'undefined', (byCategory.get(d.category || 'undefined') || 0) + 1);
	return {
		from, to, truck_days: days.length, security_truck_days: sec.length, allowed_truck_days: days.length - sec.length,
		level3_pct: sec.length ? Math.round(100 * sec.filter((d) => (d.level || 1) >= 3).length / sec.length) : 0, levels,
		repeat: [...trucks.values()].map((t) => ({ ...t, yards: [...t.yards].slice(0, 3) })).sort((a, b) => b.days - a.days).slice(0, 40),
		rare, categories: [...byCategory.entries()].map(([category, truck_days]) => ({ category, truck_days, allowed: isAllowed(category) })).sort((a, b) => b.truck_days - a.truck_days).slice(0, 20),
	};
}

export const PIPELINE: { stage: string; pattern: string; owner: string }[] = [
	{ stage: 'POD not uploaded', pattern: '^POD not Uploaded Consolidated Report$', owner: 'Dispatch' },
	{ stage: 'POD uploaded, not audited', pattern: 'POD uploaded but not Audited', owner: 'Audit' },
	{ stage: 'Audited, not invoiced', pattern: 'Audited but not Invoiced', owner: 'Billing' },
	{ stage: 'Delivered without bill-to', pattern: 'without "Bill To"', owner: 'Billing' },
	{ stage: 'T-Check invoice not uploaded', pattern: '^T-Check Invoice Not Uploaded as of', owner: 'T-Check / accounts payable' },
	{ stage: 'T-Check MIR work order pending', pattern: '^T-Check MIR Work Order', owner: 'Service' },
	{ stage: 'Flex N Gate not audited or invoiced', pattern: '^FLEX N ?GATE', owner: 'Billing' },
];

/** Work and money stuck between delivery and invoice: daily level per stage (subject count), weekly averages, rising streaks. */
export async function pipeline(toIn: string, weeks = 8) {
	const s = await getSettings();
	const to = await completeDay(toIn);
	const tz = s.general.timezone;
	const from = addDays(to, -(weeks * 7) + 1);
	const out: any[] = [];
	for (const p of PIPELINE) {
		const d = await q<any>(`select date(m.sent_at at time zone $4)::text as day, max(coalesce(m.subject_count, m.row_count))::int n, max(m.subject_value)::float as value
			from messages m join report_families rf on rf.key=m.family_key where rf.key ~* $3 and is_system and date(m.sent_at at time zone $4) between $1::date and $2::date group by 1 order by 1`, [from, to, p.pattern, tz]);
		if (!d.length) continue;
		const wk: { week: string; avg: number; value: number | null }[] = [];
		for (let i = weeks - 1; i >= 0; i--) {
			const a = addDays(to, -(i * 7) - 6), b = addDays(to, -(i * 7));
			const xs = d.filter((x) => x.day >= a && x.day <= b);
			if (!xs.length) continue;
			const vals = xs.filter((x) => x.value != null);
			wk.push({ week: a, avg: Math.round(xs.reduce((s2, x) => s2 + x.n, 0) / xs.length), value: vals.length ? Math.round(vals.reduce((s2, x) => s2 + x.value, 0) / vals.length) : null });
		}
		let rising = 0;
		for (let i = wk.length - 1; i > 0 && wk[i].avg > wk[i - 1].avg; i--) rising++;
		const last = d[d.length - 1];
		out.push({ stage: p.stage, owner: p.owner, latest: last.n, latest_day: last.day, latest_value: last.value, weeks: wk, rising_weeks: rising,
			change_pct: wk.length >= 2 && wk[0].avg ? Math.round(100 * (wk[wk.length - 1].avg - wk[0].avg) / wk[0].avg) : null });
	}
	return { to, weeks, stages: out, rising: out.filter((x) => x.rising_weeks >= s.alerts.pipelineRisingWeeks) };
}

/** Reports whose daily level over the last 28 days moved by drift % or more against the 90 days before, and stayed moved for 3 weeks. */
export async function drift(toIn: string) {
	const s = await getSettings();
	const to = await completeDay(toIn);
	const tz = s.general.timezone;
	const rows = await q<any>(`
		with d as (select m.family_key, date(m.sent_at at time zone $2::text) as day, max(coalesce(m.subject_count, m.row_count)) n
			from messages m where m.is_system and m.family_key is not null and date(m.sent_at at time zone $2::text) between $1::date - 117 and $1::date group by 1,2)
		select d.family_key, rf.name, rf.category, rf.status_list,
			avg(n) filter (where day > $1::date - 28)::float recent, avg(n) filter (where day <= $1::date - 28)::float before,
			avg(n) filter (where day > $1::date - 7)::float w1, avg(n) filter (where day > $1::date - 14 and day <= $1::date - 7)::float w2, avg(n) filter (where day > $1::date - 21 and day <= $1::date - 14)::float w3,
			count(*) filter (where day <= $1::date - 28)::int days_before
		from d join report_families rf on rf.key=d.family_key where rf.enabled and rf.kind in ('exception','kpi') group by 1,2,3,4`, [to, tz]);
	return rows.filter((r) => r.days_before >= 20 && r.before >= 3 && r.recent != null).map((r) => {
		const pct = Math.round(100 * (r.recent - r.before) / r.before);
		const held = [r.w1, r.w2, r.w3].every((w) => w != null && (pct > 0 ? w > r.before : w < r.before));
		return { family_key: r.family_key, name: r.name, category: r.category, status_list: r.status_list, before: Math.round(r.before), recent: Math.round(r.recent), change_pct: pct, held,
			direction: pct > 0 ? 'worse' : 'better' };
	}).filter((r) => Math.abs(r.change_pct) >= s.alerts.driftPct && r.held).sort((a, b) => Math.abs(b.change_pct) - Math.abs(a.change_pct));
}

export const DEPARTMENTS: { key: string; label: string; categories: string[] }[] = [
	{ key: 'operations', label: 'Operations', categories: ['dispatch', 'security', 'border'] },
	{ key: 'customer', label: 'Customer service', categories: ['service'] },
	{ key: 'finance', label: 'Finance', categories: ['billing'] },
	{ key: 'safety', label: 'Safety and service', categories: ['maintenance', 'compliance'] },
	{ key: 'documents', label: 'Documents', categories: ['documents'] },
	{ key: 'it', label: 'IT and systems', categories: ['system'] },
];

/** Each report in a department: level yesterday against its 28-day average, open items, oldest open item, the person with most lines. */
export async function groupHealth(categories: string[], toIn: string) {
	const tz = (await getSettings()).general.timezone;
	const to = await completeDay(toIn);
	const fams = await q<any>(`
		with d as (select m.family_key, date(m.sent_at at time zone $3) as day, max(coalesce(m.subject_count, m.row_count)) n, count(*) emails
			from messages m join report_families rf on rf.key=m.family_key where rf.category = any($2) and m.is_system and date(m.sent_at at time zone $3) between $1::date - 28 and $1::date group by 1,2)
		select rf.key, rf.name, rf.category, rf.kind, rf.status_list, rf.owner,
			(select n from d where d.family_key=rf.key order by day desc limit 1)::int latest, (select max(day)::text from d where d.family_key=rf.key) latest_day,
			round(avg(d.n) filter (where d.day < $1::date)::numeric, 1)::float avg28, sum(d.emails)::int emails
		from report_families rf join d on d.family_key=rf.key where rf.enabled group by rf.key order by emails desc`, [to, categories, tz]);
	const issues = await persistentIssues({ from: addDays(to, -29), to, minDays: 1, openOnly: true, limit: 20000 });
	const persons = await q<any>(`select r.family_key, r.person, count(*)::int n from report_rows r join report_families rf on rf.key=r.family_key
		where rf.category = any($2) and r.day between $1::date - 6 and $1::date and r.person is not null group by 1,2`, [to, categories]);
	return fams.map((f) => {
		const its = issues.filter((i) => i.family_key === f.key);
		const top = persons.filter((p) => p.family_key === f.key).sort((a, b) => b.n - a.n)[0];
		const change = f.avg28 ? Math.round(100 * ((f.latest ?? 0) - f.avg28) / f.avg28) : null;
		return { ...f, change_pct: change, open_items: its.length, oldest_open_days: its.reduce((m2, i) => Math.max(m2, i.span_days || i.days), 0), top_person: top ? `${top.person} (${top.n})` : null,
			state: f.kind !== 'exception' || f.status_list ? 'info' : change == null ? 'info' : change >= 25 ? 'red' : change <= -20 ? 'green' : 'amber' };
	});
}

/** Figures for one department's health report (the AI writes it up with the skill "How to write a department health report"). */
export async function departmentStats(dept: string, to: string) {
	const d = DEPARTMENTS.find((x) => x.key === dept);
	if (!d) throw new Error('Unknown department');
	const from = addDays(to, -6);
	const reports = await groupHealth(d.categories, to);
	const fams = new Set(reports.map((r) => r.key));
	const sc = await scorecard({ from: addDays(to, -13), to });
	const people = sc.lines.filter((l: any) => fams.has(l.family_key) && !l.shared);
	const byPerson = new Map<string, any>();
	for (const l of people) { const p = byPerson.get(l.name) || { name: l.name, open_items: 0, lines_last7: 0, lines_prev7: 0 }; p.open_items += l.open_items; p.lines_last7 += l.lines_last7; p.lines_prev7 += l.lines_prev7; byPerson.set(l.name, p); }
	const plist = [...byPerson.values()];
	const hb = await heartbeat(from, to);
	const dq = await dataQuality(from, to);
	const out: any = {
		department: d.label, week_ending: to,
		green: reports.filter((r) => r.state === 'green').map((r) => ({ report: r.name, latest: r.latest, avg28: r.avg28, change_pct: r.change_pct })),
		red: reports.filter((r) => r.state === 'red').map((r) => ({ report: r.name, latest: r.latest, avg28: r.avg28, change_pct: r.change_pct, open_items: r.open_items, oldest_open_days: r.oldest_open_days, owner: r.owner || r.top_person })),
		most_open: plist.sort((a, b) => b.open_items - a.open_items).slice(0, 3),
		most_improved: plist.filter((p) => p.lines_prev7 >= 10).sort((a, b) => a.lines_last7 / a.lines_prev7 - b.lines_last7 / b.lines_prev7).slice(0, 2),
		missing_reports: hb.byReport.filter((r) => fams.has(r.family_key) && r.missing).map((r) => ({ report: r.name, missing_days: r.missing })),
		data_quality: dq.reports.filter((r) => fams.has(r.family_key)).slice(0, 3).map((r) => ({ report: r.name, score: r.score, fields: r.top_fields })),
	};
	if (dept === 'it') out.robots = (await robots(from, to)).totals;
	if (dept === 'finance') out.pipeline = (await pipeline(to)).stages.map((s2) => ({ stage: s2.stage, latest: s2.latest, value: s2.latest_value, rising_weeks: s2.rising_weeks, change_pct: s2.change_pct }));
	if (dept === 'customer') out.customers_at_risk = (await customers(addDays(to, -27), to)).at_risk.map((c) => ({ customer: c.customer, late: c.late_delivery_lines, waiting: c.waiting_lines, median_wait_h: c.median_wait_h }));
	return out;
}

function plainHealth(st: any): string {
	const L = [`**${st.department}**, week ending ${st.week_ending}`];
	L.push('', '**Green: going well**', ...(st.green.length ? st.green.slice(0, 4).map((g: any) => `- ${g.report}: ${g.latest} (average ${g.avg28}, ${g.change_pct}%)`) : ['- no data']));
	L.push('', '**Red: needs attention**', ...(st.red.length ? st.red.slice(0, 5).map((r: any) => `- ${r.report}: ${r.latest} (average ${r.avg28}, +${r.change_pct}%), ${r.open_items} open, oldest ${r.oldest_open_days} days${r.owner ? `, ${r.owner}` : ''}`) : ['- no data']));
	if (st.most_open.length) L.push('', '**People**', ...st.most_open.map((p: any) => `- ${p.name}: ${p.open_items} open items`));
	if (st.missing_reports.length) L.push('', '**Data and systems**', ...st.missing_reports.slice(0, 3).map((m: any) => `- ${m.report} missing on ${m.missing_days} day(s)`));
	return L.join('\n');
}

export async function departmentReport(dept: string, to: string) {
	const s = await getSettings();
	const stats = await departmentStats(dept, to);
	let narrative = plainHealth(stats);
	let model = 'rules';
	if (s.ai.provider !== 'rules') {
		try {
			const r = await aiText({ purpose: 'health', strong: true, system: `You write for ${s.general.orgName}.\n\n${await contextFor('health', 40_000)}`,
				prompt: `Figures for the ${stats.department} department, week ending ${to} (JSON):\n${JSON.stringify(stats)}\n\nWrite the department health report.`, maxTokens: 1500 });
			if (r.text.trim()) { narrative = r.text.trim(); model = r.model; }
		} catch (e: any) { console.warn('[health] AI not used:', e.message); }
	}
	await q(`insert into health_reports (day, department, stats, narrative, model) values ($1,$2,$3,$4,$5)
		on conflict (day, department) do update set stats=excluded.stats, narrative=excluded.narrative, model=excluded.model, created_at=now()`, [to, dept, stats, narrative, model]);
	return { day: to, department: dept, narrative, model, stats };
}

export const departmentsFor = () => DEPARTMENTS.map((d) => ({ ...d, labels: d.categories.map((c) => CATEGORIES.find((x) => x.key === c)?.label || c) }));

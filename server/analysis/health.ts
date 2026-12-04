/**
 * System health (skills S02 to S05 and S19 in Knowledge & Skills):
 *   heartbeat     each report's normal schedule is learned from history; every day is checked for missing,
 *                 late and quiet runs, and for batch failures (several daily reports missing the same day)
 *   robots        Trip Event Update robot stops and report error emails, by day, type and report
 *   mail          bounced addresses still on report lists, out-of-office replies, leavers still receiving,
 *                 report emails per recipient, and the noisiest reports
 *   data quality  placeholder values, missing ETA inputs, cut lists and impossible values, by report
 */
import { q, one } from '../db';
import { getSettings } from '../settings';
import { dataNow } from './alerts';
import { localDay } from '../mail/ingest';
import { ERROR_TYPES } from './extract';

export type Cadence = 'hourly' | 'daily' | 'weekly' | 'monthly' | 'irregular';
export interface Schedule {
	cadence: Cadence; hour: number; minute: number; dows: number[]; dom?: number | null; per_day: number; days_seen: number; toleranceMinutes?: number; learned_at?: string;
	/** share of due days the report actually came (0 to 1); below 0.95 it is probably not sent when there is nothing to report */
	presence?: number;
	/** the longest gap between two emails of the day that is still normal for this report (hours, 95th percentile) */
	gap_p95?: number;
}

const addDays = (day: string, k: number) => new Date(new Date(`${day}T12:00:00Z`).getTime() + k * 86400_000).toISOString().slice(0, 10);
const dowOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/** Learns each report's schedule from the last 8 weeks of email (stored on the report family; an override set in Rules wins). */
export async function learnSchedules(): Promise<number> {
	const tz = (await getSettings()).general.timezone;
	const to = localDay(await dataNow(), tz);
	const from = addDays(to, -55);
	const rows = await q<any>(`
		with d as (
			select family_key, date(sent_at at time zone $3) as day, count(*)::int n,
				min(extract(hour from sent_at at time zone $3) * 60 + extract(minute from sent_at at time zone $3))::int first_min,
				extract(epoch from max(gap)) / 3600.0 max_gap
			from (select family_key, sent_at, sent_at - lag(sent_at) over (partition by family_key, date(sent_at at time zone $3) order by sent_at) gap
				from messages where family_key is not null and is_system and date(sent_at at time zone $3) between $1::date and $2::date) m group by 1,2)
		select family_key, json_agg(json_build_object('day', day::text, 'n', n, 'm', first_min, 'g', coalesce(max_gap, 0)) order by day) days from d group by 1`, [from, to, tz]);
	let n = 0;
	for (const r of rows) {
		const days: { day: string; n: number; m: number; g: number }[] = r.days;
		const seen = days.length;
		const span = Math.max(1, (new Date(to).getTime() - new Date(days[0].day).getTime()) / 86400_000 + 1);
		const perDay = days.reduce((s, d) => s + d.n, 0) / seen;
		const byDow = new Array(7).fill(0);
		days.forEach((d) => byDow[dowOf(d.day)]++);
		const weeks = span / 7;
		let cadence: Cadence = 'irregular';
		let dows: number[] = [];
		let dom: number | null = null;
		const doms = new Map<number, number>();
		days.forEach((d) => { const k = Number(d.day.slice(8, 10)); doms.set(k, (doms.get(k) || 0) + 1); });
		const topDom = [...doms.entries()].sort((a, b) => b[1] - a[1])[0];
		const topDow = byDow.indexOf(Math.max(...byDow));
		if (seen < 2) cadence = 'irregular';
		else if (span >= 40 && seen <= span / 20 && topDom && topDom[1] >= seen * 0.6) { cadence = 'monthly'; dom = topDom[0]; }
		else if (weeks >= 2 && seen <= weeks * 1.5 && byDow[topDow] >= seen * 0.7) { cadence = 'weekly'; dows = [topDow]; }
		else {
			// a weekday is "expected" when the report came on at least 60% of those weekdays in the period
			dows = byDow.map((c, i) => ({ c, i })).filter((x) => x.c >= Math.max(2, (weeks * 0.6))).map((x) => x.i);
			if (dows.length >= 3) cadence = perDay >= 6 ? 'hourly' : 'daily';
			else { cadence = 'irregular'; dows = []; }
		}
		// how often it came on the days it was due
		let dueDays = 0;
		for (let d = days[0].day; d <= to; d = addDays(d, 1)) if (cadence === 'monthly' ? Number(d.slice(8, 10)) === dom : dows.includes(dowOf(d))) dueDays++;
		const cameDue = days.filter((d) => (cadence === 'monthly' ? Number(d.day.slice(8, 10)) === dom : dows.includes(dowOf(d.day)))).length;
		const gaps = days.map((d) => d.g).sort((a, b) => a - b);
		const sched: Schedule = {
			cadence, dows, dom, per_day: Math.round(perDay * 10) / 10, days_seen: seen,
			presence: dueDays ? Math.round(100 * cameDue / dueDays) / 100 : 0, gap_p95: Math.round((gaps[Math.floor(gaps.length * 0.95)] || 0) * 10) / 10,
			hour: Math.floor(median(days.map((d) => d.m)) / 60), minute: median(days.map((d) => d.m)) % 60, learned_at: new Date().toISOString(),
		};
		await q('update report_families set schedule=$2 where key=$1', [r.family_key, sched]);
		n++;
	}
	return n;
}

export interface HeartbeatRow { family_key: string; name: string; category: string; kind: string; cadence: Cadence; expected: string | null; first_at: string | null; last_at: string | null; emails: number; status: 'on_time' | 'late' | 'missing' | 'quiet' | 'not_due' | 'gap'; late_minutes: number | null; max_gap_hours: number | null; owner: string | null; zero_silent: boolean | null }

function due(s: Schedule, day: string) {
	if (s.cadence === 'irregular') return false;
	if (s.cadence === 'monthly') return Number(day.slice(8, 10)) === s.dom;
	return s.dows.includes(dowOf(day));
}

/** The heartbeat of every scheduled report for each day in a range: on time, late, missing, quiet (not sent when nothing to report), or a long gap in an hourly report. */
export async function heartbeat(from: string, to: string) {
	const s = await getSettings();
	const tz = s.general.timezone;
	const tol = s.alerts.lateToleranceMinutes;
	const fams = await q<any>(`select key, name, category, kind, owner, zero_silent, sla_hours, coalesce(schedule_override, schedule) sched from report_families
		where enabled and in_use and coalesce(schedule_override, schedule) is not null and coalesce(schedule_override, schedule)->>'cadence' <> 'irregular' and category <> 'system'`);
	const arrivals = await q<any>(`select family_key, date(sent_at at time zone $3)::text as day, count(*)::int emails, min(sent_at) first_at, max(sent_at) last_at,
			min(extract(hour from sent_at at time zone $3) * 60 + extract(minute from sent_at at time zone $3))::int first_min,
			array_agg(extract(epoch from sent_at)::bigint order by sent_at) times
		from messages where family_key is not null and is_system and date(sent_at at time zone $3) between $1::date and $2::date group by 1,2`, [from, to, tz]);
	const byKey = new Map<string, any>();
	for (const a of arrivals) byKey.set(`${a.family_key}|${a.day}`, a);
	const days: string[] = [];
	for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
	const rows: (HeartbeatRow & { day: string })[] = [];
	for (const f of fams) {
		const sc: Schedule = f.sched;
		for (const day of days) {
			const a = byKey.get(`${f.key}|${day}`);
			const isDue = due(sc, day);
			const expMin = sc.hour * 60 + sc.minute;
			const base = { day, family_key: f.key, name: f.name, category: f.category, kind: f.kind, cadence: sc.cadence, owner: f.owner, zero_silent: f.zero_silent,
				expected: isDue ? `${String(sc.hour).padStart(2, '0')}:${String(sc.minute).padStart(2, '0')}` : null,
				first_at: a?.first_at || null, last_at: a?.last_at || null, emails: a?.emails || 0, late_minutes: null as number | null, max_gap_hours: null as number | null };
			if (!a) {
				if (!isDue) continue;
				// not sent when there is nothing to report: set in Rules, or learned (came on under 90% of due days)
				const quiet = f.zero_silent === true || (f.zero_silent == null && (sc.presence ?? 1) < 0.95);
				rows.push({ ...base, status: quiet ? 'quiet' : 'missing' });
				continue;
			}
			let status: HeartbeatRow['status'] = isDue ? 'on_time' : 'not_due';
			if (sc.cadence === 'hourly') {
				const t: number[] = a.times;
				let gap = 0;
				for (let i = 1; i < t.length; i++) gap = Math.max(gap, (t[i] - t[i - 1]) / 3600);
				base.max_gap_hours = Math.round(gap * 10) / 10;
				if (gap > Math.max(s.alerts.gapHours, (sc.gap_p95 || 0) * 1.5)) status = 'gap';
			} else if (isDue && a.first_min - expMin > (sc.toleranceMinutes || tol)) {
				status = 'late';
				base.late_minutes = a.first_min - expMin;
			}
			rows.push({ ...base, status });
		}
	}
	const perDay = days.map((day) => {
		const r = rows.filter((x) => x.day === day);
		// a batch failure counts only reports that reliably come every due day (presence 97%+ or confirmed in Rules)
		const reliable = new Set(fams.filter((f) => f.zero_silent === false || (f.sched.presence ?? 0) >= 0.97).map((f) => f.key));
		const missingDaily = r.filter((x) => x.status === 'missing' && x.cadence !== 'hourly' && reliable.has(x.family_key));
		return { day, due: r.filter((x) => x.status !== 'not_due').length, on_time: r.filter((x) => x.status === 'on_time').length, late: r.filter((x) => x.status === 'late').length,
			missing: r.filter((x) => x.status === 'missing').length, quiet: r.filter((x) => x.status === 'quiet').length, gaps: r.filter((x) => x.status === 'gap').length,
			batch_failure: missingDaily.length >= s.alerts.batchMissing, missing_reports: missingDaily.map((x) => x.name) };
	});
	const byReport = fams.map((f) => {
		const r = rows.filter((x) => x.family_key === f.key);
		return { family_key: f.key, name: f.name, category: f.category, cadence: f.sched.cadence, expected: `${String(f.sched.hour).padStart(2, '0')}:${String(f.sched.minute).padStart(2, '0')}`,
			dows: f.sched.dows, owner: f.owner, zero_silent: f.zero_silent, sla_hours: f.sla_hours, due: r.filter((x) => x.status !== 'not_due').length,
			missing: r.filter((x) => x.status === 'missing').length, late: r.filter((x) => x.status === 'late').length, gaps: r.filter((x) => x.status === 'gap').length,
			quiet: r.filter((x) => x.status === 'quiet').length, last_at: r.filter((x) => x.last_at).map((x) => x.last_at).sort().pop() || null,
			missing_days: r.filter((x) => x.status === 'missing').map((x) => x.day) };
	}).sort((a, b) => b.missing + b.gaps + b.late * 0.3 - (a.missing + a.gaps + a.late * 0.3));
	return { from, to, perDay, byReport, rows };
}

/** Robot stops and report error emails: by day, by type and by report, and reports failing again and again. */
export async function robots(from: string, to: string) {
	const tz = (await getSettings()).general.timezone;
	const daily = await q<any>(`select date(sent_at at time zone $3)::text as day, count(*) filter (where error_type='robot_stopped')::int robot_stops,
			count(*) filter (where error_type is not null and error_type <> 'robot_stopped')::int errors
		from messages where error_type is not null and date(sent_at at time zone $3) between $1::date and $2::date group by 1 order by 1`, [from, to, tz]);
	const byType = await q<any>(`select error_type, count(*)::int n, count(distinct date(sent_at at time zone $3))::int days from messages
		where error_type is not null and error_type <> 'robot_stopped' and date(sent_at at time zone $3) between $1::date and $2::date group by 1 order by 2 desc`, [from, to, tz]);
	const byReport = await q<any>(`select regexp_replace(rf.name, '[\\s.]*(Date:)?\\s*Error Email.*$', '', 'i') report, count(*)::int n, count(distinct date(m.sent_at at time zone $3))::int days,
			max(m.sent_at) last_at, (array_agg(m.error_text order by m.sent_at desc))[1] last_error, (array_agg(m.error_type order by m.sent_at desc))[1] last_type
		from messages m join report_families rf on rf.key=m.family_key
		where m.error_type is not null and m.error_type <> 'robot_stopped' and date(m.sent_at at time zone $3) between $1::date and $2::date group by 1 order by 2 desc`, [from, to, tz]);
	const errors = await q<any>(`select error_text, error_type, count(*)::int n, max(sent_at) last_at from messages
		where error_type is not null and error_type <> 'robot_stopped' and date(sent_at at time zone $3) between $1::date and $2::date group by 1,2 order by 3 desc limit 30`, [from, to, tz]);
	const hours = await q<any>(`select extract(hour from sent_at at time zone $3)::int as hour, count(*)::int n from messages
		where error_type='robot_stopped' and date(sent_at at time zone $3) between $1::date and $2::date group by 1 order by 1`, [from, to, tz]);
	const totals = { robot_stops: daily.reduce((s, d) => s + d.robot_stops, 0), robot_days: daily.filter((d) => d.robot_stops).length,
		errors: daily.reduce((s, d) => s + d.errors, 0), error_days: daily.filter((d) => d.errors).length };
	return { from, to, totals, daily, byType: byType.map((t) => ({ ...t, label: ERROR_TYPES[t.error_type] || t.error_type })), byReport, errors, hours };
}

/** Mail delivery: bounces, out-of-office, leavers still receiving, load per recipient, and the noisiest reports. */
export async function mailHealth(from: string, to: string) {
	const s = await getSettings();
	const tz = s.general.timezone;
	const bounces = await q<any>(`select e.address, count(*)::int bounces, min(e.at) first_at, max(e.at) last_at,
			(select count(distinct family_key)::int from recipient_daily r where r.address=e.address and r.day >= date(min(e.at) at time zone $3)) reports_after,
			(select coalesce(sum(emails),0)::int from recipient_daily r where r.address=e.address and r.day >= date(min(e.at) at time zone $3)) emails_after,
			(select array_agg(distinct rf.name) from recipient_daily r join report_families rf on rf.key=r.family_key where r.address=e.address and r.day >= $2::date - 7) still_on
		from mail_events e where e.kind='bounce' and date(e.at at time zone $3) between $1::date and $2::date group by 1 order by 4 desc`, [from, to, tz]);
	const away = await q<any>(`select e.address, count(*)::int replies, min(e.at) first_at, max(e.at) last_at, p.name, p.deputy
		from mail_events e left join people p on lower(p.email)=e.address
		where e.kind='auto_reply' and date(e.at at time zone $3) between $1::date and $2::date group by e.address, p.name, p.deputy order by 4 desc`, [from, to, tz]);
	const leavers = await q<any>(`select p.name, p.email, p.left_on, sum(r.emails)::int emails, max(r.day)::text last_day
		from people p join recipient_daily r on r.address=lower(p.email) where (not p.active or p.left_on is not null) and r.day between $1::date and $2::date
		and (p.left_on is null or r.day > p.left_on) group by 1,2,3 order by 4 desc`, [from, to]);
	const days = Math.max(1, (new Date(to).getTime() - new Date(from).getTime()) / 86400_000 + 1);
	const load = await q<any>(`select r.address, round(sum(r.emails) / $3::numeric, 1)::float per_day, count(distinct r.family_key)::int reports, p.name, p.role, p.team
		from recipient_daily r left join people p on lower(p.email)=r.address where r.day between $1::date and $2::date
		group by r.address, p.name, p.role, p.team order by 2 desc limit 40`, [from, to, days]);
	const noisy = await q<any>(`with e as (select family_key, count(*)::int emails from messages where is_system and family_key is not null and date(sent_at at time zone $4) between $1::date and $2::date group by 1),
		rc as (select family_key, count(distinct address)::int recipients from recipient_daily where day between $1::date and $2::date group by 1)
		select rf.key, rf.name, rf.category, round(e.emails / $3::numeric, 1)::float per_day, coalesce(rc.recipients, 0) recipients,
			round(e.emails / $3::numeric * coalesce(rc.recipients, 0))::int deliveries_per_day
		from e join report_families rf on rf.key=e.family_key left join rc on rc.family_key=e.family_key order by 6 desc limit 25`, [from, to, days, tz]);
	const repeat = await q<any>(`with x as (select r.family_key, r.entity_key, count(distinct r.day) d from report_rows r where r.day between $1::date and $2::date and r.entity_key is not null group by 1,2)
		select family_key, round(100.0 * count(*) filter (where d >= 2) / count(*))::int repeat_pct from x group by 1`, [from, to]);
	const rp = new Map(repeat.map((r) => [r.family_key, r.repeat_pct]));
	return {
		from, to, bounces, away, leavers, load,
		overloaded: load.filter((l) => l.per_day >= s.alerts.recipientLoadMax).length,
		noisy: noisy.map((n) => {
			const pct = rp.get(n.key) ?? null;
			const suggestion = n.per_day >= 6 && (pct ?? 0) >= 70 ? 'Hourly repeats: show in the app or send one digest a day' : n.recipients >= 8 ? 'Many recipients: send to the owner and team only' : n.per_day >= 6 ? 'High volume: consider a digest' : '';
			return { ...n, repeat_pct: pct, suggestion };
		}),
	};
}

const PROBLEM_VALUES = `^(undefined|null|n/?a|na|none|#n/a)$`;
const PROBLEM_PHRASES = `(driver hos not available|location coordinates not found|not found|invalid)`;
/** the same checks on the JSON text of a line, so each line is read once */
const PV_TEXT = `": "(undefined|null|n/?a|na|none|#n/a)"`;
const IMPOSSIBLE_TEXT = `"[^"]*(hours since|in hours\\)|current time)[^"]*": "([2-9][0-9]{3}|[0-9]{5,})(\\.[0-9]+)?"`;

const dqCache = new Map<string, { at: number; value: any }>();

/** Data quality per report: lines with placeholder values or missing ETA inputs, lists cut short, impossible values (cached 10 minutes). */
export async function dataQuality(from: string, to: string): Promise<{ from: string; to: string; score: number; lines: number; problem_lines: number; reports: any[] }> {
	const key = `${from}|${to}`;
	const hit = dqCache.get(key);
	if (hit && Date.now() - hit.at < 600_000) return hit.value;
	const value = await dataQualityNow(from, to);
	dqCache.set(key, { at: Date.now(), value });
	if (dqCache.size > 50) dqCache.delete(dqCache.keys().next().value!);
	return value;
}

async function dataQualityNow(from: string, to: string) {
	const tz = (await getSettings()).general.timezone;
	const per = await q<any>(`
		with r as (
			select r.family_key, r.cells::text t from report_rows r where r.day between $1::date and $2::date)
		select r.family_key, rf.name, rf.category, count(*)::int lines, count(*) filter (where t ~* '${PV_TEXT}')::int placeholder,
			count(*) filter (where t ~* '${PROBLEM_PHRASES}')::int eta_missing, count(*) filter (where t ~* '${IMPOSSIBLE_TEXT}')::int impossible
		from r join report_families rf on rf.key=r.family_key group by 1,2,3`, [from, to]);
	const cut = await q<any>(`select family_key, count(*)::int emails, count(*) filter (where subject_count > row_count and row_count > 0)::int cut, sum(greatest(coalesce(subject_count,0) - row_count, 0))::int missing_lines,
			count(*) filter (where subject ~* 'undefined')::int undefined_subjects
		from messages where is_system and family_key is not null and date(sent_at at time zone $3) between $1::date and $2::date group by 1`, [from, to, tz]);
	const cm = new Map(cut.map((c) => [c.family_key, c]));
	const fields = await q<any>(`select r.family_key, c.key field, c.value, count(*)::int n from report_rows r, jsonb_each_text(r.cells) c
		where r.day between $1::date and $2::date and r.cells::text ~* '(${PV_TEXT})|${PROBLEM_PHRASES}' and (c.value ~* '${PROBLEM_VALUES}' or c.value ~* '${PROBLEM_PHRASES}')
		group by 1,2,3 order by 4 desc limit 80`, [from, to]);
	const reports = per.map((p) => {
		const c: any = cm.get(p.family_key) || {};
		const bad = Math.max(p.placeholder, p.eta_missing) + p.impossible;
		return { ...p, emails: c.emails || 0, cut_emails: c.cut || 0, missing_lines: c.missing_lines || 0, undefined_subjects: c.undefined_subjects || 0,
			score: p.lines ? Math.max(0, Math.round(100 * (1 - Math.min(p.lines, bad) / p.lines))) : 100,
			top_fields: fields.filter((f) => f.family_key === p.family_key).slice(0, 3).map((f) => `${f.field}: "${f.value}" (${f.n})`) };
	}).filter((r) => r.placeholder || r.eta_missing || r.impossible || r.cut_emails || r.undefined_subjects)
		.sort((a, b) => (b.lines - b.lines * b.score / 100) - (a.lines - a.lines * a.score / 100));
	const totals = await one<any>(`select count(*)::int lines from report_rows where day between $1::date and $2::date`, [from, to]);
	const badLines = reports.reduce((s, r) => s + Math.round(r.lines * (100 - r.score) / 100), 0);
	return { from, to, score: totals?.lines ? Math.round(100 * (1 - badLines / totals.lines)) : 100, lines: totals?.lines || 0, problem_lines: badLines, reports };
}

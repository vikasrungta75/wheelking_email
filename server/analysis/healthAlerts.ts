/**
 * Alerts from the health and accountability skills (thresholds in Settings → Alerts):
 *   missing_run      a scheduled report did not arrive on a day it was due (S02)
 *   batch_failure    several daily reports missing on the same day (S02)
 *   robot_down       the Trip Event Update robot stopped many times in one day (S03)
 *   error_repeat     a report's robot failed on several of the last 7 days (S03)
 *   bounce           an address on a report list no longer exists (S04)
 *   data_quality     a report's data quality fell sharply (S05)
 *   person_top3      a person in the top 3 of a report two weeks running (S07)
 *   drift            a report's level has moved for weeks (S08)
 *   pipeline_rising  a billing stage has risen several weeks running (S14)
 *   yard_rare        a truck not seen for 30 days left a yard without a trip and reached Alert 3 (S12)
 */
import { q } from '../db';
import { getSettings } from '../settings';
import { localDay } from '../mail/ingest';
import { learnSchedules, heartbeat, dataQuality } from './health';
import { scorecard } from './accountability';
import { drift, pipeline, yard } from './business';

const addDays = (day: string, k: number) => new Date(new Date(`${day}T12:00:00Z`).getTime() + k * 86400_000).toISOString().slice(0, 10);

async function raise(rule: string, ref: string, title: string, detail: string, severity: 'red' | 'amber', link: string | null) {
	const r = await q('insert into alerts (rule, ref_key, title, detail, severity, link) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id', [rule, ref, title.slice(0, 300), detail.slice(0, 2000), severity, link]);
	return r.length;
}

let lastLearned = '';

export async function evaluateHealthAlerts(now: Date) {
	const s = await getSettings();
	const a = s.alerts;
	const tz = s.general.timezone;
	const today = localDay(now, tz);
	const yday = addDays(today, -1);
	let n = 0;

	// schedules are re-learned once a day
	if (lastLearned !== today) { await learnSchedules(); lastLearned = today; }

	// S02 heartbeat for yesterday (a complete day)
	const hb = await heartbeat(yday, yday);
	const day = hb.perDay[0];
	if (day?.batch_failure) {
		n += await raise('batch_failure', yday, `${day.missing_reports.length} daily reports did not arrive on ${yday}`,
			`Missing: ${day.missing_reports.slice(0, 12).join('; ')}. When several reports fail together the report engine itself is the likely cause.`, 'red', `/health?tab=heartbeat&from=${yday}&to=${yday}`);
	}
	for (const r of hb.rows.filter((x) => x.status === 'missing' || x.status === 'gap')) {
		if (r.status === 'missing' && day?.batch_failure && r.cadence !== 'hourly') continue; // already in the batch alert
		n += await raise('missing_run', `${r.family_key}|${yday}`,
			r.status === 'gap' ? `${r.name}: no email for ${r.max_gap_hours} hours on ${yday}` : `${r.name} did not arrive on ${yday}`,
			r.status === 'gap' ? `This report normally arrives about ${r.cadence === 'hourly' ? 'every hour' : 'daily'}.` : `Usually ${r.cadence} at ${r.expected}.${r.owner ? ` Owner: ${r.owner}.` : ''} If it is not sent when there is nothing to report, mark it so in Rules → Report rules.`,
			'amber', `/health?tab=heartbeat`);
	}

	// S03 robots: stops in a day, and reports failing again and again
	const stops = await q<any>(`select date(sent_at at time zone $2)::text as day, count(*)::int n, min(sent_at) first_at, max(sent_at) last_at from messages
		where error_type='robot_stopped' and sent_at > $1::timestamptz - interval '2 days' group by 1 having count(*) >= $3`, [now, tz, a.robotStopsPerDay]);
	for (const st of stops) n += await raise('robot_down', st.day, `Trip Event Update robot stopped ${st.n} times on ${st.day}`,
		`Between ${new Date(st.first_at).toISOString().slice(11, 16)} and ${new Date(st.last_at).toISOString().slice(11, 16)} UTC. Trip events, late-load and waiting-time reports may be stale.`, 'red', `/health?tab=robots`);
	const repeats = await q<any>(`select rf.name, m.family_key, count(distinct date(m.sent_at at time zone $2))::int days, (array_agg(m.error_text order by m.sent_at desc))[1] last_error
		from messages m join report_families rf on rf.key=m.family_key where m.error_type is not null and m.error_type <> 'robot_stopped' and m.sent_at > $1::timestamptz - interval '7 days'
		group by 1,2 having count(distinct date(m.sent_at at time zone $2)) >= $3`, [now, tz, a.errorRepeatDays]);
	const week = today.slice(0, 8) + String(Math.ceil(Number(today.slice(8)) / 7));
	for (const r of repeats) n += await raise('error_repeat', `${r.family_key}|${week}`, `${r.name.replace(/[\s.]*(Date:)?\s*Error Email.*$/i, '')} failed on ${r.days} of the last 7 days`,
		`Last error: ${r.last_error || 'not given'}`, 'red', `/health?tab=robots`);

	// S04 bounces: once per address
	const bounces = await q<any>(`select address, min(at) first_at, count(*)::int n from mail_events where kind='bounce' and at > $1::timestamptz - interval '3 days' group by 1`, [now]);
	for (const b of bounces) n += await raise('bounce', b.address, `${b.address} no longer exists but still receives reports`,
		`${b.n} bounce(s) since ${new Date(b.first_at).toISOString().slice(0, 10)}. Remove it from the report lists or add a deputy (People).`, 'amber', `/health?tab=mail`);

	// S05 data quality: a report's score yesterday against the 14 days before
	const dqY = await dataQuality(yday, yday);
	const dqB = await dataQuality(addDays(yday, -14), addDays(yday, -1));
	const before = new Map(dqB.reports.map((r) => [r.family_key, r]));
	for (const r of dqY.reports) {
		const b = before.get(r.family_key);
		const bScore = b ? b.score : 100;
		if (r.lines >= 20 && bScore - r.score >= a.dqDropPoints) n += await raise('data_quality', `${r.family_key}|${yday}`, `${r.name}: data quality ${r.score}% on ${yday} (was ${bScore}%)`,
			r.top_fields.join('; '), 'amber', `/health?tab=quality`);
	}

	// S07 a person in the top 3 of a report two weeks running, with real volume: one alert per person per week, listing the reports
	const sc = await scorecard({ from: addDays(today, -13), to: today });
	const byPerson = new Map<string, any[]>();
	for (const l of sc.lines.filter((x: any) => x.top_repeat && !x.shared && x.open_items >= 10 && x.lines_last7 >= 20)) byPerson.set(l.pkey, [...(byPerson.get(l.pkey) || []), l]);
	for (const [pkey, ls] of byPerson) {
		const open = ls.reduce((s2, l) => s2 + l.open_items, 0);
		n += await raise('person_top3', `${pkey}|${week}`, `${ls[0].name}: top 3 two weeks running in ${ls.length} report${ls.length > 1 ? 's' : ''}`,
			ls.map((l) => `${l.family_name}: ${l.lines_last7} lines this week (${l.lines_prev7} the week before), ${l.open_items} open, oldest ${l.oldest_open_days ?? 0} days`).join('\n') + (ls[0].team ? `\nTeam: ${ls[0].team}` : ''),
			open >= 100 ? 'red' : 'amber', `/accountability?person=${encodeURIComponent(ls[0].name)}`);
	}

	// S08 drift, S14 pipeline, S12 rare trucks
	for (const d of (await drift(today)).filter((x) => !x.status_list && x.direction === 'worse')) {
		n += await raise('drift', `${d.family_key}|${week}`, `${d.name}: up ${d.change_pct}% over 4 weeks`, `About ${d.recent} a day in the last 28 days against ${d.before} in the 90 days before.`, 'amber', `/business?tab=trends`);
	}
	for (const p of (await pipeline(today)).rising) {
		n += await raise('pipeline_rising', `${p.stage}|${week}`, `${p.stage}: rising ${p.rising_weeks} weeks running`, `Now ${p.latest}${p.latest_value ? `, value ${Math.round(p.latest_value).toLocaleString('en-CA')}` : ''}; owner ${p.owner}.`, 'red', `/business?tab=pipeline`);
	}
	// S12 trucks not seen for 30 days that reached Alert 3: one alert a day listing them, red if any left at night
	const y = await yard(addDays(today, -1), today);
	const rare = y.rare.filter((x: any) => x.level >= 3);
	if (rare.length) {
		n += await raise('yard_rare', today, `${rare.length} truck${rare.length > 1 ? 's' : ''} out of the yard without a trip reached Alert 3 (not seen in 30 days)`,
			rare.slice(0, 15).map((t: any) => `${t.truck}: ${t.category || 'no category'}${t.yard ? `, ${t.yard}` : ''}${t.night ? ', at night' : ''}`).join('\n'),
			rare.some((t: any) => t.night) ? 'red' : 'amber', `/business?tab=yard`);
	}
	return n;
}

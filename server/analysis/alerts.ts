/**
 * In-app alerts (nothing is emailed: the platform only reads mail). Rules, with thresholds in Settings → Alerts:
 *   persistent   items that have just been reported on N or more days and are still open, one alert per report
 *                per day (Rules → Alert rules; every exception report by default, status lists left out)
 *   ai_red       a report email the AI rated red
 *   spike        a report family with far more lines than its 14-day average
 *   silent       a report that normally arrives every day has stopped arriving
 *   system       a report robot stopped or sent an error email
 *   red_thread   a conversation rated red
 *   watch_word   a person's email containing a watch-word (legal, claim, theft …)
 * Each alert is raised once (rule + reference). People mark alerts useful or not: that is the
 * "alerts nobody needed" measure in the monthly accuracy report.
 */
import { q, one } from '../db';
import { getSettings } from '../settings';
import { persistentIssues } from './issues';
import { localDay } from '../mail/ingest';
import { evaluateHealthAlerts } from './healthAlerts';

async function raise(rule: string, ref: string, title: string, detail: string, severity: 'red' | 'amber', link: string | null) {
	const r = await q('insert into alerts (rule, ref_key, title, detail, severity, link) values ($1,$2,$3,$4,$5,$6) on conflict do nothing returning id', [rule, ref, title.slice(0, 300), detail.slice(0, 2000), severity, link]);
	return r.length;
}

/** The latest moment the data covers: now for live mail, the last email for an imported history. */
export async function dataNow(): Promise<Date> {
	const r = await one<{ t: Date | null }>('select max(sent_at) t from messages');
	const t = r?.t ? new Date(r.t) : new Date();
	return t.getTime() > Date.now() ? new Date() : t;
}

export async function evaluateAlerts() {
	const s = await getSettings();
	const a = s.alerts;
	const now = await dataNow();
	const tz = s.general.timezone;
	const today = localDay(now, tz);
	const from30 = localDay(new Date(now.getTime() - 30 * 86400_000), tz);
	let n = 0;

	// stuck items: an item that has just reached its report's stuck-days threshold (Rules → Alert rules). All exception
	// reports count equally unless "only reports marked alert" is chosen; status lists are left out.
	const fams = await q<any>("select key, stuck_days from report_families where enabled and kind='exception' and stuck_days is not null");
	const minT = Math.min(a.persistentDays, ...fams.map((f) => f.stuck_days).filter((x) => x > 0));
	const issues = await persistentIssues({ from: from30, to: today, minDays: Math.max(1, minT), openOnly: true, limit: 50000, statusLists: !a.skipStatusLists });
	const crossing = issues.filter((x) => {
		if (!a.allReports && !x.alert) return false;
		if (a.skipStatusLists && x.status_list) return false;
		const t = x.stuck_days || a.persistentDays;
		return x.days >= t && x.days_before < t;
	});
	if (a.groupByReport) {
		const byFam = new Map<string, any[]>();
		for (const i of crossing) byFam.set(i.family_key, [...(byFam.get(i.family_key) || []), i]);
		for (const [fk, list] of byFam) {
			const t = list[0].stuck_days || a.persistentDays;
			list.sort((x, y) => y.days - x.days);
			n += await raise('persistent', `${fk}|${today}`,
				`${list.length} item${list.length > 1 ? 's' : ''} in ${list[0].family_name} reported on ${t}+ days`,
				list.slice(0, 12).map((i) => `${i.entity_key}: ${i.days} days since ${i.first_day}${i.team ? `, ${i.team}` : ''}${i.person ? `, ${i.person}` : ''}`).join('\n') + (list.length > 12 ? `\n… and ${list.length - 12} more` : ''),
				list.some((i) => i.days >= t * 2) ? 'red' : 'amber', `/issues?family=${encodeURIComponent(fk)}&minDays=${t}&open=1`);
		}
	} else {
		for (const i of crossing.slice(0, 200)) {
			const t = i.stuck_days || a.persistentDays;
			n += await raise('persistent', `${i.family_key}|${i.entity_key}`,
				`${i.entity_key}: ${i.family_name} on ${i.days} days`,
				`Reported ${i.hits} times on ${i.days} days since ${i.first_day}${i.team ? `, ${i.team}` : ''}${i.person ? `, ${i.person}` : ''}. Still being reported.`,
				i.days >= t * 2 ? 'red' : 'amber', `/issues?family=${encodeURIComponent(i.family_key)}&entity=${encodeURIComponent(i.entity_key)}`);
		}
	}

	// AI reading: report emails the AI rated red (one alert per report per day)
	const redReads = await q<any>(`select m.family_key, rf.name, count(*)::int n, (array_agg(m.ai_reading->>'severity_reason' order by m.sent_at desc))[1] reason, (array_agg(m.id order by m.sent_at desc))[1] id
		from messages m join report_families rf on rf.key=m.family_key
		where m.ai_status in ('done','cached') and m.ai_reading->>'severity'='red' and m.sent_at > $1::timestamptz - interval '1 day' and not rf.status_list
		group by 1,2`, [now]);
	for (const r of redReads) n += await raise('ai_red', `${r.family_key}|${today}`, `Red in ${r.name}${r.n > 1 ? ` (${r.n} emails)` : ''}`, r.reason || '', 'red', `/messages/${r.id}`);

	// spikes: yesterday's lines against the 14 days before
	const yday = localDay(new Date(now.getTime() - 86400_000), tz);
	const spikes = await q<any>(`
		with d as (select family_key, day, count(*) n from report_rows where day between ($1::date - 14) and $1::date group by 1,2),
		base as (select family_key, sum(n) filter (where day < $1::date) / 14.0 avg, max(n) filter (where day = $1::date) y from d group by 1)
		select b.*, rf.name from base b join report_families rf on rf.key=b.family_key
		where rf.enabled and rf.kind='exception' and b.y >= $2 and b.y > b.avg * $3`, [yday, a.spikeMin, a.spikeFactor]);
	for (const sp of spikes) {
		n += await raise('spike', `${sp.family_key}|${yday}`, `${sp.name}: ${sp.y} lines on ${yday}`,
			`About ${Math.round(sp.avg)} a day over the previous 14 days (${(sp.y / Math.max(sp.avg, 1)).toFixed(1)}×).`, 'amber', `/reports/${encodeURIComponent(sp.family_key)}`);
	}

	// silent: daily reports that stopped
	const silent = await q<any>(`
		select m.family_key, rf.name, max(m.sent_at) last, count(distinct date(m.sent_at)) days
		from messages m join report_families rf on rf.key=m.family_key
		where m.sent_at > $1::timestamptz - interval '14 days' and rf.enabled
		group by 1,2 having count(distinct date(m.sent_at)) >= 12 and max(m.sent_at) < $1::timestamptz - ($2 || ' hours')::interval`, [now, a.silentHours]);
	for (const f of silent) {
		n += await raise('silent', `${f.family_key}|${new Date(f.last).toISOString().slice(0, 10)}`, `${f.name} has stopped arriving`,
			`It came on ${f.days} of the last 14 days; last one ${new Date(f.last).toISOString().slice(0, 16).replace('T', ' ')} UTC. Check the report robot in the TMS.`, 'amber', `/reports/${encodeURIComponent(f.family_key)}`);
	}

	// system health reports: one alert per failing report per day (robot stops are counted by the robot_down rule)
	const sys = await q<any>(`select m.family_key, rf.name, date(m.sent_at at time zone $2)::text as day, count(*)::int n, (array_agg(m.id order by m.sent_at desc))[1] id,
			(array_agg(m.error_text order by m.sent_at desc))[1] error_text
		from messages m join report_families rf on rf.key=m.family_key
		where rf.category='system' and rf.enabled and m.sent_at > $1::timestamptz - interval '2 days' and coalesce(m.error_type, '') <> 'robot_stopped' group by 1,2,3`, [now, tz]);
	for (const m of sys) n += await raise('system', `${m.family_key}|${m.day}`, `${m.name}${m.n > 1 ? ` (${m.n} times)` : ''} on ${m.day}`,
		`${m.error_text ? `Error: ${m.error_text}. ` : ''}The report was not generated; reports that depend on it may be stale or missing.`, 'amber', `/messages/${m.id}`);

	// red conversations
	if (a.redThreads) {
		const reds = await q<any>(`select id, subject, rag_reason, external_party from threads where coalesce(reviewed_rag, rag)='red' and last_at > $1::timestamptz - interval '3 days'`, [now]);
		for (const t of reds) n += await raise('red_thread', `thread|${t.id}`, `Red: ${t.subject}`, `${t.external_party ? `${t.external_party}: ` : ''}${t.rag_reason || ''}`, 'red', `/conversations/${t.id}`);
	}

	// watch-words in people's email
	const words = a.watchWords.map((w) => w.trim()).filter(Boolean);
	if (words.length) {
		const re = `\\m(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`;
		const hits = await q<any>(`select id, subject, from_addr, thread_id, substring(subject || ' ' || body_text from $2) word from messages
			where not is_system and sent_at > $1::timestamptz - interval '2 days' and (subject || ' ' || body_text) ~* $2 limit 50`, [now, re]);
		for (const h of hits) n += await raise('watch_word', `msg|${h.id}`, `"${h.word}" in: ${h.subject}`, `From ${h.from_addr}`, 'amber', h.thread_id ? `/conversations/${h.thread_id}` : `/messages/${h.id}`);
	}

	// health and accountability (Knowledge & Skills S02 to S19)
	try { n += await evaluateHealthAlerts(now); } catch (e: any) { console.error('[alerts] health:', e.message); }
	return n;
}

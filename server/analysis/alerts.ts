/**
 * In-app alerts (nothing is emailed: the platform only reads mail). Rules, with thresholds in Settings → Alerts:
 *   persistent   an exception about the same order/truck/T-Check reported on N or more days and still open
 *                (only for report families marked "alert" in Knowledge & Skills → Report catalogue)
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

	// persistent exceptions: raised when an item crosses the threshold (the backlog is on the Persistent issues page)
	const issues = await persistentIssues({ from: from30, to: today, minDays: a.persistentDays, openOnly: true, limit: 2000 });
	const seen = new Set<string>();
	const crossing = issues.filter((x) => x.alert && x.days_before < a.persistentDays && !seen.has(x.entity_key) && seen.add(x.entity_key));
	for (const i of crossing.slice(0, 100)) {
		n += await raise('persistent', `${i.family_key}|${i.entity_key}`,
			`${i.entity_key}: ${i.family_name} on ${i.days} days`,
			`Reported ${i.hits} times on ${i.days} days since ${i.first_day}${i.team ? `, ${i.team}` : ''}${i.person ? `, ${i.person}` : ''}. Still being reported.`,
			i.days >= a.persistentDays * 2 ? 'red' : 'amber', `/issues?family=${encodeURIComponent(i.family_key)}&entity=${encodeURIComponent(i.entity_key)}`);
	}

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

	// system health reports
	const sys = await q<any>(`select m.id, m.subject, m.sent_at from messages m join report_families rf on rf.key=m.family_key
		where rf.category='system' and rf.enabled and m.sent_at > $1::timestamptz - interval '2 days'`, [now]);
	for (const m of sys) n += await raise('system', `msg|${m.id}`, m.subject, 'A report robot stopped or failed; reports that depend on it may be stale or missing.', 'amber', `/messages/${m.id}`);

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
	return n;
}

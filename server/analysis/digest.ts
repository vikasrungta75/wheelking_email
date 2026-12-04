/**
 * The daily briefing: one page for management instead of hundreds of alert emails. Figures are computed here;
 * the AI only writes them up (skill "How to write the daily briefing"). Without the AI the figures are listed.
 */
import { q, one } from '../db';
import { getSettings } from '../settings';
import { aiText } from '../ai/llm';
import { contextFor } from '../kb/kb';
import { persistentIssues, repeatOffenders } from './issues';
import { CATEGORIES } from './categories';
import { heartbeat, robots, mailHealth } from './health';
import { scorecard } from './accountability';
import { pipeline, customers } from './business';

export async function digestStats(day: string) {
	const fam = await q<any>(`
		with d as (select family_key, day, count(*) n from report_rows where day between ($1::date - 14) and $1::date group by 1,2),
		e as (select family_key, date(sent_at at time zone $2) as day, count(*) n from messages where family_key is not null and sent_at between ($1::date - 15)::timestamptz and ($1::date + 2)::timestamptz group by 1,2)
		select rf.key, rf.name, rf.category, rf.kind,
			coalesce((select n from d where d.family_key=rf.key and d.day=$1::date),0)::int lines,
			round(coalesce((select sum(n) from d where d.family_key=rf.key and d.day < $1::date),0) / 14.0, 1)::float avg_lines,
			coalesce((select n from e where e.family_key=rf.key and e.day=$1::date),0)::int emails,
			(select count(*)::int from e where e.family_key=rf.key and e.day < $1::date and e.day >= $1::date - 14) days_present
		from report_families rf where rf.enabled`, [day, (await getSettings()).general.timezone]);
	const active = fam.filter((f) => f.lines || f.emails || f.avg_lines);
	const byCategory = CATEGORIES.map((c) => ({
		category: c.label,
		emails: active.filter((f) => f.category === c.key).reduce((s, f) => s + f.emails, 0),
		lines: active.filter((f) => f.category === c.key).reduce((s, f) => s + f.lines, 0),
		avg_lines: Math.round(active.filter((f) => f.category === c.key).reduce((s, f) => s + f.avg_lines, 0)),
	})).filter((c) => c.emails || c.lines || c.avg_lines);
	const exceptions = active.filter((f) => f.kind === 'exception');
	const change = exceptions.filter((f) => f.days_present >= 10).map((f) => ({ key: f.key, report: f.name, lines: f.lines, avg: f.avg_lines, delta: Math.round(f.lines - f.avg_lines) }));
	const worse = change.filter((c) => c.delta > 0 && c.lines >= 5).sort((a, b) => b.delta - a.delta).slice(0, 6);
	const better = change.filter((c) => c.delta < 0 && c.avg >= 5).sort((a, b) => a.delta - b.delta).slice(0, 6);
	const teams = await q<any>(`select r.team, count(*)::int lines from report_rows r join report_families rf on rf.key=r.family_key
		where r.day=$1::date and r.team is not null and rf.category='service' group by 1 order by 2 desc limit 10`, [day]);
	const from30 = new Date(new Date(day).getTime() - 30 * 86400_000).toISOString().slice(0, 10);
	const persistent = (await persistentIssues({ from: from30, to: day, minDays: 3, openOnly: true, limit: 10 }))
		.map((i) => ({ report: i.family_name, item: i.entity_key, days: i.days, since: i.first_day, team: i.team, person: i.person, customer: i.last_cells?.Customer || null }));
	const threads = await q<any>(`select subject, external_party, coalesce(reviewed_rag, rag) rag, customer_state, rag_reason, topic from threads
		where date(last_at at time zone $2) = $1::date and (coalesce(reviewed_rag, rag)='red' or customer_state in ('at_risk','dissatisfied')) limit 15`, [day, (await getSettings()).general.timezone]);
	const convCount = await one<any>(`select count(*)::int n, count(*) filter (where coalesce(reviewed_rag,rag)='red')::int red, count(*) filter (where coalesce(reviewed_rag,rag)='amber')::int amber
		from threads where date(last_at at time zone $2) = $1::date`, [day, (await getSettings()).general.timezone]);
	const system = await q<any>(`select m.subject from messages m join report_families rf on rf.key=m.family_key where rf.category='system' and date(m.sent_at at time zone $2)=$1::date limit 10`, [day, (await getSettings()).general.timezone]);

	// What the AI noticed when it read the day's report emails
	const tz = (await getSettings()).general.timezone;
	const aiRed = await q<any>(`select rf.name report, count(*)::int emails, (array_agg(m.ai_reading->>'severity_reason' order by m.sent_at desc))[1] reason,
			(array_agg(m.ai_reading->'notable' order by m.sent_at desc))[1] notable
		from messages m join report_families rf on rf.key=m.family_key
		where m.ai_status in ('done','cached') and m.ai_reading->>'severity'='red' and date(m.sent_at at time zone $2)=$1::date and not rf.status_list
		group by 1 order by 2 desc limit 8`, [day, tz]);
	const aiErrors = await q<any>(`select e as error, count(*)::int emails from messages m, jsonb_array_elements_text(coalesce(m.ai_reading->'data_errors','[]'::jsonb)) e
		where m.ai_status in ('done','cached') and date(m.sent_at at time zone $2)=$1::date group by 1 order by 2 desc limit 6`, [day, tz]);

	// Repeat offenders over the last 30 days
	const offenders: any[] = [];
	for (const dim of ['truck', 'driver', 'customer', 'team']) {
		const top = await repeatOffenders({ from: from30, to: day, dim, minDays: 3, limit: 3 });
		for (const o of top) offenders.push({ type: dim, value: o.value, days: o.days, reports: o.reports, items: o.items, trend: o.trend, still_open: o.open, top_reports: o.reports_list.slice(0, 3).map((r: any) => r.name) });
	}

	// Items that reached the stuck threshold yesterday (new chronic problems)
	const s0 = await getSettings();
	const newlyStuck = (await persistentIssues({ from: from30, to: day, minDays: s0.alerts.persistentDays, openOnly: true, limit: 5000 }))
		.filter((i) => i.days_before < (i.stuck_days || s0.alerts.persistentDays));
	const stuckByReport = new Map<string, { report: string; items: number; examples: string[]; teams: Set<string> }>();
	for (const i of newlyStuck) {
		const x = stuckByReport.get(i.family_name) || { report: i.family_name as string, items: 0, examples: [] as string[], teams: new Set<string>() };
		x.items++; if (x.examples.length < 3) x.examples.push(i.entity_key); if (i.team || i.person) x.teams.add(i.team || i.person);
		stuckByReport.set(i.family_name, x);
	}

	// Focus today: candidates ranked by a simple score; the AI picks and words 3 to 5 of them
	const focus: { score: number; what: string; size: string; owner: string; why: string }[] = [];
	for (const sys of system.slice(0, 2)) focus.push({ score: 100, what: `Report robot problem: ${sys.subject}`, size: 'reports built on it may be stale', owner: 'IT / TMS support', why: 'system' });
	for (const r of aiRed.slice(0, 3)) focus.push({ score: 80 + r.emails, what: `${r.report}: rated red by the AI`, size: `${r.emails} email(s)`, owner: '', why: r.reason || '' });
	for (const x of [...stuckByReport.values()].sort((a, b) => b.items - a.items).slice(0, 3)) focus.push({ score: 60 + x.items, what: `${x.items} item(s) in ${x.report} reached ${s0.alerts.persistentDays} days`, size: `e.g. ${x.examples.join(', ')}`, owner: [...x.teams].slice(0, 3).join(', '), why: 'newly stuck' });
	for (const w of worse.slice(0, 2)) {
		const top = await q<any>(`select coalesce(team, person) who, count(*)::int n from report_rows where family_key=$1 and day=$2::date and coalesce(team, person) is not null group by 1 order by 2 desc limit 2`, [w.key, day]);
		focus.push({ score: 50 + Math.min(40, w.delta), what: `${w.report} up sharply`, size: `${w.lines} lines vs ${w.avg} a day`, owner: top.map((t: any) => `${t.who} (${t.n})`).join(', '), why: 'got worse' });
	}
	for (const o of offenders.filter((o) => o.trend === 'up' && o.still_open).slice(0, 2)) focus.push({ score: 45 + o.reports, what: `${o.type} ${o.value} keeps coming up`, size: `${o.days} days, ${o.reports} report(s): ${o.top_reports.join(', ')}`, owner: '', why: 'repeat offender, rising' });
	for (const p of persistent.slice(0, 2)) focus.push({ score: 30 + p.days, what: `${p.item} in ${p.report}`, size: `${p.days} days since ${p.since}`, owner: [p.team, p.person].filter(Boolean).join(', '), why: 'longest open' });
	for (const t of threads.slice(0, 2)) focus.push({ score: 70, what: `Customer ${t.external_party || t.subject}`, size: t.rag, owner: '', why: t.rag_reason || '' });
	// Health and accountability (skills S02 to S19)
	const from14 = new Date(new Date(day).getTime() - 13 * 86400_000).toISOString().slice(0, 10);
	const hb = await heartbeat(day, day);
	const missingRuns = hb.rows.filter((r) => r.status === 'missing').map((r) => ({ report: r.name, usual: r.expected, owner: r.owner }));
	const gapRuns = hb.rows.filter((r) => r.status === 'gap').map((r) => ({ report: r.name, hours: r.max_gap_hours }));
	const rb = await robots(day, day);
	const mail = await mailHealth(day, day);
	const sc = await scorecard({ from: from14, to: day });
	const pl = await pipeline(day);
	const cust = await customers(new Date(new Date(day).getTime() - 27 * 86400_000).toISOString().slice(0, 10), day);
	if (hb.perDay[0]?.batch_failure) focus.push({ score: 110, what: `${hb.perDay[0].missing_reports.length} daily reports did not arrive`, size: hb.perDay[0].missing_reports.slice(0, 4).join(', '), owner: 'IT / TMS support', why: 'batch failure' });
	if (rb.totals.robot_stops >= s0.alerts.robotStopsPerDay) focus.push({ score: 105, what: `Trip Event Update robot stopped ${rb.totals.robot_stops} times`, size: 'trip status and late-load reports may be stale', owner: 'IT / TMS support', why: 'robot down' });
	for (const p of pl.rising.slice(0, 2)) focus.push({ score: 65, what: `${p.stage} rising ${p.rising_weeks} weeks running`, size: `${p.latest}${p.latest_value ? `, value ${Math.round(p.latest_value)}` : ''}`, owner: p.owner, why: 'money stuck' });
	focus.sort((a, b) => b.score - a.score);

	return {
		system_health: { robot_stops: rb.totals.robot_stops, error_emails: rb.totals.errors, failing_reports: rb.byReport.slice(0, 5).map((r) => ({ report: r.report, error: r.last_error })) },
		heartbeat: { batch_failure: !!hb.perDay[0]?.batch_failure, missing: missingRuns.slice(0, 10), gaps: gapRuns.slice(0, 5), late: hb.rows.filter((r) => r.status === 'late').length },
		mail: { bounced: mail.bounces.map((b) => b.address), away: mail.away.map((a) => a.name || a.address) },
		pipeline: pl.stages.map((p) => ({ stage: p.stage, latest: p.latest, value: p.latest_value, rising_weeks: p.rising_weeks, change_pct_8w: p.change_pct })),
		scorecard: { top_repeat: sc.top_repeat.slice(0, 5).map((p) => ({ person: p.name, team: p.team, reports: p.top_repeat, open_items: p.open_items })), improved: sc.improved.map((p) => ({ person: p.name, last7: p.lines_last7, prev7: p.lines_prev7 })), counts_not_rates: true },
		customers: cust.at_risk.slice(0, 5).map((c) => ({ customer: c.customer, late_lines: c.late_delivery_lines, waiting_lines: c.waiting_lines, median_wait_h: c.median_wait_h && Math.round(c.median_wait_h * 10) / 10 })),
		day,
		report_emails: active.reduce((s, f) => s + f.emails, 0),
		exception_lines: exceptions.reduce((s, f) => s + f.lines, 0),
		by_category: byCategory,
		got_worse: worse,
		got_better: better,
		service_lines_by_team: teams,
		persistent_open: persistent,
		conversations: { ...convCount, red_or_at_risk: threads },
		system_events: system.map((x) => x.subject),
		focus_today: focus.slice(0, 7).map(({ score, ...f }) => f),
		newly_stuck: [...stuckByReport.values()].map((x) => ({ report: x.report, items: x.items, examples: x.examples, owners: [...x.teams].slice(0, 3) })),
		repeat_offenders: offenders,
		ai_red_reports: aiRed.map((r) => ({ report: r.report, emails: r.emails, reason: r.reason, notable: (r.notable || []).slice(0, 3) })),
		data_errors: aiErrors,
	};
}

function plain(st: any): string {
	const L: string[] = [`**${st.day}**: ${st.report_emails} report emails, ${st.exception_lines} exception lines.`];
	if (st.focus_today?.length) L.push('', '**Focus today**', ...st.focus_today.slice(0, 5).map((f: any) => `- ${f.what} (${f.size})${f.owner ? ` — ${f.owner}` : ''}`));
	if (st.got_worse.length) L.push('', '**Got worse**', ...st.got_worse.map((c: any) => `- ${c.report}: ${c.lines} (average ${c.avg})`));
	if (st.got_better.length) L.push('', '**Got better**', ...st.got_better.map((c: any) => `- ${c.report}: ${c.lines} (average ${c.avg})`));
	if (st.persistent_open.length) L.push('', '**Still open**', ...st.persistent_open.map((p: any) => `- ${p.item} — ${p.report}: ${p.days} days since ${p.since}${p.team ? `, ${p.team}` : ''}${p.person ? `, ${p.person}` : ''}`));
	if (st.repeat_offenders?.length) L.push('', '**Repeat offenders (30 days)**', ...st.repeat_offenders.slice(0, 6).map((o: any) => `- ${o.type} ${o.value}: ${o.days} days, ${o.reports} report(s)${o.trend === 'up' ? ', rising' : ''}`));
	if (st.conversations.red_or_at_risk.length) L.push('', '**Customers**', ...st.conversations.red_or_at_risk.map((t: any) => `- ${t.external_party || t.subject}: ${t.rag_reason}`));
	if (st.system_events.length) L.push('', '**System**', ...st.system_events.slice(0, 5).map((x: string) => `- ${x}`));
	if (st.heartbeat?.missing?.length) L.push('', '**Reports that did not arrive**', ...st.heartbeat.missing.map((m: any) => `- ${m.report} (usually ${m.usual})`));
	if (st.scorecard?.top_repeat?.length) L.push('', '**Top 3 two weeks running**', ...st.scorecard.top_repeat.map((p: any) => `- ${p.person}: ${p.reports.join(', ')} (${p.open_items} open)`));
	if (st.pipeline?.length) L.push('', '**Billing pipeline**', ...st.pipeline.map((p: any) => `- ${p.stage}: ${p.latest}${p.rising_weeks >= 2 ? `, rising ${p.rising_weeks} weeks` : ''}`));
	if (st.mail?.bounced?.length) L.push('', '**Bounced addresses**', ...st.mail.bounced.map((a: string) => `- ${a}`));
	return L.join('\n');
}

export async function buildDigest(day: string) {
	const s = await getSettings();
	const stats = await digestStats(day);
	let narrative = plain(stats);
	let model = 'rules';
	if (s.ai.provider !== 'rules') {
		try {
			const r = await aiText({
				purpose: 'digest',
				strong: true,
				system: `You write for the management of ${s.general.orgName}.\n\n${await contextFor('digest', 60_000)}`,
				prompt: `Figures for ${day} (JSON):\n${JSON.stringify(stats)}\n\nWrite the daily briefing.`,
				maxTokens: 2000,
			});
			if (r.text.trim()) { narrative = r.text.trim(); model = r.model; }
		} catch (e: any) {
			console.warn('[digest] AI not used:', e.message);
		}
	}
	await q(`insert into digests (day, stats, narrative, model) values ($1,$2,$3,$4)
		on conflict (day) do update set stats=excluded.stats, narrative=excluded.narrative, model=excluded.model, created_at=now()`, [day, stats, narrative, model]);
	return { day, narrative, model };
}

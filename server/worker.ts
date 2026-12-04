/**
 * Background work, every few minutes (Settings → Mailboxes → read every N minutes):
 *   1. read new mail from each mailbox (Microsoft 365, read-only) and analyse report emails with rules
 *   2. the AI reads the new report emails (checks the rules, summarises, flags what stands out)
 *   3. the AI analyses new or changed conversations, and names new kinds of report
 *   4. alerts are checked
 *   5. the daily briefing is written once a day after the set hour; department health reports once a week (Monday)
 *   6. email content older than the retention period (at most 90 days) is removed from this app; the analysis
 *      (report lines, conversation analysis, counts and trends) is kept for good. The mailboxes are never touched.
 */
import { q } from './db';
import { getSettings, MAX_EMAIL_DAYS } from './settings';
import { microsoftConfigured, readMailbox } from './mail/graph';
import { ingestBatch } from './mail/ingest';
import { analysePending } from './analysis/threads';
import { describeNewFamilies } from './analysis/describe';
import { evaluateAlerts, dataNow } from './analysis/alerts';
import { buildDigest } from './analysis/digest';
import { localDay } from './mail/ingest';
import { readPendingReports } from './analysis/reportReading';
import { departmentReport, DEPARTMENTS } from './analysis/business';

export const workerState = { running: false, lastTick: null as string | null, lastResult: {} as any, lastError: null as string | null };

export async function syncMailboxes(budgetMs: number) {
	if (!(await microsoftConfigured())) return { skipped: 'Microsoft 365 not set up' };
	const s = await getSettings();
	const start = Date.now();
	const out: Record<string, any> = {};
	const boxes = await q<any>('select * from mailboxes where enabled order by id');
	for (const mb of boxes) {
		let stored = 0;
		try {
			let state = mb.sync_state || {};
			for (;;) {
				const page = await readMailbox(mb.address, mb.folders?.length ? mb.folders : s.sync.folders, s.sync.lookbackDays, state);
				const r = page.messages.length ? await ingestBatch(mb.id, page.messages) : { stored: 0 };
				stored += r.stored;
				state = page.state;
				await q('update mailboxes set sync_state=$2, last_sync_at=now(), last_error=null where id=$1', [mb.id, state]);
				if (!page.more || Date.now() - start > budgetMs) break;
			}
			out[mb.address] = stored;
		} catch (e: any) {
			out[mb.address] = `error: ${e.message}`;
			await q('update mailboxes set last_error=$2 where id=$1', [mb.id, String(e.message).slice(0, 500)]);
		}
	}
	return out;
}

async function maybeDigest() {
	const s = await getSettings();
	if (!s.digest.enabled) return null;
	const now = await dataNow();
	const tz = s.general.timezone;
	const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
	const yday = localDay(new Date(now.getTime() - 86400_000), tz);
	const live = Date.now() - now.getTime() < 6 * 3600_000;
	if (live && hour < s.digest.hour) return null;
	const have = await q('select 1 from digests where day=$1', [yday]);
	if (have.length) return null;
	const data = await q('select 1 from report_rows where day=$1 limit 1', [yday]);
	if (!data.length) return null;
	return (await buildDigest(yday)).day;
}

/** Department health reports: once a week (Monday), for the week ending the day before, after the daily briefing. */
async function maybeHealthReports() {
	const s = await getSettings();
	if (!s.digest.enabled) return null;
	const tz = s.general.timezone;
	const now = await dataNow();
	const today = localDay(now, tz);
	if (new Date(`${today}T12:00:00Z`).getUTCDay() !== 1) return null;
	const yday = localDay(new Date(now.getTime() - 86400_000), tz);
	const done: string[] = [];
	for (const d of DEPARTMENTS) {
		const have = await q('select 1 from health_reports where day=$1 and department=$2', [yday, d.key]);
		if (have.length) continue;
		await departmentReport(d.key, yday);
		done.push(d.key);
	}
	return done;
}

/**
 * Removes the content of emails older than the retention period (counted back from the newest email, so an
 * imported history is not emptied the moment it is loaded). What stays: date, mailbox, sender, the report kind,
 * team, division, person and counts (for trends), the report lines, and each conversation's analysis.
 */
export async function purgeOldEmails(keepDaysIn?: number) {
	const s = await getSettings();
	const keep = Math.max(1, Math.min(MAX_EMAIL_DAYS, keepDaysIn || s.retention.keepDays || MAX_EMAIL_DAYS));
	const cutoff = new Date((await dataNow()).getTime() - keep * 86400_000);
	const r = await q(`update messages set body_text='', to_addrs='', cc_addrs='', attachment_names='',
		subject = case when is_system then subject else '' end, from_name = case when is_system then from_name else '' end,
		purged_at = now(), ai_status = case when ai_status = 'pending' then 'skipped' else ai_status end
		where purged_at is null and sent_at < $1 returning 1`, [cutoff]);
	return r.length;
}

export async function runTick(budgetMs = 4 * 60_000) {
	if (workerState.running) return workerState.lastResult;
	workerState.running = true;
	const start = Date.now();
	const res: any = {};
	try {
		res.sync = await syncMailboxes(budgetMs * 0.4);
		res.reportReading = await readPendingReports(Math.max(20_000, budgetMs * 0.7 - (Date.now() - start)));
		res.conversations = await analysePending(Math.max(30_000, budgetMs - (Date.now() - start) - 30_000));
		res.newReports = await describeNewFamilies(3);
		res.alerts = await evaluateAlerts();
		res.digest = await maybeDigest();
		res.healthReports = await maybeHealthReports();
		res.purged = await purgeOldEmails();
		workerState.lastError = null;
	} catch (e: any) {
		workerState.lastError = e.message;
		console.error('[worker]', e.message);
	} finally {
		workerState.running = false;
		workerState.lastTick = new Date().toISOString();
		workerState.lastResult = res;
	}
	return res;
}

/**
 * Background work, every few minutes (Settings → Mailboxes → read every N minutes):
 *   1. read new mail from each mailbox (Microsoft 365, read-only) and analyse report emails with rules
 *   2. the AI analyses new or changed conversations, and names new kinds of report
 *   3. alerts are checked
 *   4. the daily briefing is written once a day after the set hour
 *   5. data older than the retention period is deleted (from this app only, never from the mailboxes)
 */
import { q } from './db';
import { getSettings } from './settings';
import { microsoftConfigured, readMailbox } from './mail/graph';
import { ingestBatch } from './mail/ingest';
import { analysePending } from './analysis/threads';
import { describeNewFamilies } from './analysis/describe';
import { evaluateAlerts, dataNow } from './analysis/alerts';
import { buildDigest } from './analysis/digest';
import { localDay } from './mail/ingest';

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

async function retention() {
	const s = await getSettings();
	if (!s.retention.keepDays) return 0;
	const r = await q(`delete from messages where sent_at < now() - ($1 || ' days')::interval returning id`, [s.retention.keepDays]);
	if (r.length) await q('delete from threads t where not exists (select 1 from messages m where m.thread_id=t.id)');
	return r.length;
}

export async function runTick(budgetMs = 4 * 60_000) {
	if (workerState.running) return workerState.lastResult;
	workerState.running = true;
	const start = Date.now();
	const res: any = {};
	try {
		res.sync = await syncMailboxes(budgetMs * 0.5);
		res.conversations = await analysePending(Math.max(30_000, budgetMs - (Date.now() - start) - 30_000));
		res.newReports = await describeNewFamilies(3);
		res.alerts = await evaluateAlerts();
		res.digest = await maybeDigest();
		res.retention = await retention();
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

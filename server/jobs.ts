/**
 * Background jobs (one process, one minute tick):
 *   - analysis run every N minutes (Admin → Settings → Analysis), only when Microsoft 365 is connected
 *   - moving issues out of the D / D-1 window to Historical (also checked on every dashboard load)
 *   - purging cached email text after its hours, and logs after their retention
 *   - High issues with no owner (optional alert), and the daily hallucination-metric check
 */
import { q, tx } from './db';
import { getSettings } from './settings';
import { currentWindow, now, dayIn } from './time';
import { runAnalysis, runState } from './pipeline/run';
import { mailSource, sourceReady } from './mail/index';
import { checkHighUnowned } from './alerts/notify';
import { checkMetricAlerts } from './quality/metrics';
import { logError } from './audit';

/** Issues whose originating email day is now outside the window get moved_to_historical_at (status, owner, notes kept). */
export async function moveAged(): Promise<number> {
	const s = await getSettings();
	const w = currentWindow(s.general.timezone, s.analysis.windowDays);
	const moved = await q<{ id: number }>('update issues set moved_to_historical_at=now() where moved_to_historical_at is null and email_day < $1::date returning id', [w.firstDay]);
	for (const r of moved) await q("insert into issue_events (issue_id, type, after, reason) values ($1,'moved_to_historical',$2,'Email day is outside the current window')", [r.id, JSON.stringify({ window_start: w.firstDay })]);
	return moved.length;
}

export async function purge() {
	const s = await getSettings();
	const r = s.retention;
	await q('delete from thread_cache where expires_at < now()');
	await q(`delete from runs where started_at < now() - ($1 || ' days')::interval`, [r.runDays]);
	await q(`delete from email_log where at < now() - ($1 || ' days')::interval`, [r.emailLogDays]);
	await q(`delete from error_log where at < now() - ($1 || ' days')::interval`, [r.errorDays]);
	await q(`delete from verification_results where at < now() - ($1 || ' days')::interval`, [r.verificationDays]);
	await tx(async (c) => {
		await c.query("select set_config('app.retention', 'on', true)");
		await c.query(`delete from audit_log where at < now() - ($1 || ' days')::interval`, [r.auditDays]);
	});
}

const state = { lastScheduled: 0, lastDay: '', lastHourly: 0, lastDaily: '' };
export const jobState = state;

export async function tick() {
	const s = await getSettings();
	const t = now();
	const today = dayIn(t, s.general.timezone);
	try {
		if (state.lastDay !== today) { await moveAged(); state.lastDay = today; } // midnight in the org's time zone
		if (Date.now() - state.lastScheduled >= s.analysis.intervalMinutes * 60_000 && !runState.active.size && (await sourceReady())) {
			state.lastScheduled = Date.now();
			await runAnalysis({ kind: 'scheduled', source: mailSource() });
			await moveAged();
		}
		if (Date.now() - state.lastHourly >= 3600_000) { state.lastHourly = Date.now(); await purge(); }
		await checkHighUnowned();
		if (state.lastDaily !== today) { state.lastDaily = today; await checkMetricAlerts(); }
	} catch (e: any) {
		await logError('job', e.message);
	}
}


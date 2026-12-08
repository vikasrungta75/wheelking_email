/**
 * One-time import of historical email from CSV. Reuses the normal pipeline in backfill mode, so imported
 * email becomes Historical issues (never Current, never alerting), the knowledge base fills from the names in
 * the email, and the Performance Matrix gets its month-by-month trend. It is idempotent and resumable: each
 * email is logged in the ledger, so running again skips what is done and retries only what failed.
 */
import { q, one } from './db';
import { getSettings } from './settings';
import { currentWindow } from './time';
import { processMessage, runState } from './pipeline/run';
import { setProviderOverride, aiStatus } from './ai/llm';
import { loadCsvFiles, csvSource } from './mail/csvImport';
import { logError } from './audit';

export interface ImportJob {
	running: boolean;
	files: string[];
	by: string;
	provider: 'configured' | 'offline';
	total: number;
	done: number;
	issues: number;
	working: number;
	skipped: number;
	failed: number;
	startedAt: string | null;
	finishedAt: string | null;
	runId: number | null;
	note: string;
	stop: boolean;
}

let job: ImportJob | null = null;
export const importStatus = () => job;

export async function startImport(opts: { files: string[]; from?: string; to?: string; provider: 'configured' | 'offline'; by: string }): Promise<{ ok: true; total: number } | { ok: false; error: string }> {
	if (job?.running) return { ok: false, error: 'An import is already running' };
	const loaded = loadCsvFiles(opts.files);
	if (!loaded.count) return { ok: false, error: 'No valid rows found in the selected file(s)' };
	const s = await getSettings();
	// make sure every mailbox named in the CSV exists (paused, so the live schedule never touches it)
	for (const address of loaded.mailboxes) await q("insert into mailboxes (address, paused) values ($1, true) on conflict (address) do nothing", [address]);
	const boxes = await q<any>('select * from mailboxes where lower(address) = any($1)', [loaded.mailboxes]);
	const from = opts.from || loaded.minDay!;
	const to = opts.to || loaded.maxDay!;
	job = { running: true, files: opts.files, by: opts.by, provider: opts.provider, total: loaded.count, done: 0, issues: 0, working: 0, skipped: 0, failed: 0, startedAt: new Date().toISOString(), finishedAt: null, runId: null, note: '', stop: false };

	// run in the background; the caller returns immediately and the UI polls importStatus()
	(async () => {
		const source = csvSource(loaded.byMailbox);
		const window = currentWindow(s.general.timezone, s.analysis.windowDays);
		const run = (await one<{ id: number }>("insert into runs (kind, mailboxes, started_by) values ('backfill',$1,$2) returning id", [loaded.mailboxes, `import:${opts.by}`]))!;
		job!.runId = run.id;
		if (opts.provider === 'offline') setProviderOverride('offline');
		const stats: any = {};
		try {
			for (const mb of boxes) {
				const msgs = (loaded.byMailbox.get(mb.address.toLowerCase()) || []).filter((m) => { const day = m.receivedAt.toISOString().slice(0, 10); return day >= from && day <= to; });
				// group by conversation; conversations in parallel, messages within one in order
				const groups = new Map<string, typeof msgs>();
				for (const m of msgs) { const k = m.conversationId || m.graphId; groups.set(k, [...(groups.get(k) || []), m]); }
				const queue = [...groups.values()];
				runState.active.add(mb.id);
				const worker = async () => {
					for (let g = queue.shift(); g; g = queue.shift()) {
						for (const m of g) {
							if (job!.stop) return;
							if (opts.provider === 'configured') { const st = await aiStatus(); if (st.pausedUntil && (st.fallbackProvider === 'none' || st.fallbackPausedUntil)) { job!.stop = true; job!.note = `AI paused (${st.reason}). Import stopped — start it again to resume where it left off.`; return; } }
							await processMessage(m, mb, source, window, { kind: 'backfill', by: `import:${opts.by}`, backfill: { from, to } }, run.id, stats as any);
							job!.done++;
						}
					}
				};
				await Promise.all(Array.from({ length: Math.max(1, s.analysis.concurrency) }, worker));
				runState.active.delete(mb.id);
				if (job!.stop) break;
			}
			job!.issues = (stats.issues_created || 0) + (stats.issues_updated || 0);
			job!.working = stats.working_created || 0;
			job!.skipped = (stats.skipped_duplicate || 0) + (stats.skipped_excluded || 0);
			job!.failed = stats.failed || 0;
			const usage = await one<any>('select coalesce(sum(cost),0) cost from llm_usage where run_id=$1', [run.id]);
			await q("update runs set finished_at=now(), status=$2, stats=$3, cost=$4 where id=$1", [run.id, job!.stop ? 'partial' : 'ok', stats, usage.cost]);
			if (!job!.note) job!.note = `Imported ${job!.done} of ${job!.total} email(s): ${stats.issues_created || 0} issues, ${stats.working_created || 0} working-well, ${stats.skipped_duplicate || 0} already done.`;
		} catch (e: any) {
			job!.note = `Import error: ${e.message}`;
			await logError('job', `Import: ${e.message}`, null, run.id);
			await q("update runs set finished_at=now(), status='failed', error=$2 where id=$1", [run.id, String(e.message).slice(0, 500)]);
		} finally {
			setProviderOverride(null);
			for (const mb of boxes) runState.active.delete(mb.id);
			job!.running = false;
			job!.finishedAt = new Date().toISOString();
		}
	})();

	return { ok: true, total: loaded.count };
}

export function stopImport() { if (job?.running) { job.stop = true; job.note = 'Stopping…'; } }

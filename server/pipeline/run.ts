/**
 * One analysis run (§2.1–§2.2): for each mailbox, read the emails of the D / D-1 window, skip anything already
 * in the ledger, analyse the rest with thread context, ground and verify the results, apply the escalation and
 * routing rules, store issues and working-well records, and alert on Critical issues.
 *
 * Idempotent and safe to retry: the ledger key (internetMessageId, or a hash of sender + subject + sent time +
 * body) is unique, so an email is analysed once however many mailboxes it reached or how often a run repeats.
 * One run per mailbox at a time (advisory lock). Emails of one conversation are processed in order, and the
 * issue store takes a per-conversation lock, so a reply always finds the issue its thread already raised.
 */
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { q, one, tx, getPool } from '../db';
import { getSettings, type Level } from '../settings';
import { currentWindow, dayIn, startOfDay, addDays, type Window } from '../time';
import { newPartOfReply } from '../mail/text';
import type { MailSource, SourceMessage } from '../mail/source';
import { graphSource } from '../mail/graph';
import { aiJson, AiUnavailable, type CallContext } from '../ai/llm';
import { logError, audit } from '../audit';
import { extractionSchema, validateExtraction, type CandidateIssue, type CandidateWorking, type Extraction } from './schema';
import { livePrompt, renderSystem, buildUserPrompt, taxonomyNames, type ThreadMsg } from './prompts';
import { groundEntities, verifyIssue, verifyWorking, recordVerification, type Verdict, type GroundedEntities } from './verify';
import { escalationRules, applyEscalation, routeDepartment, higher } from './rules';
import { relevantEntities } from '../kb/entities';
import { categoryByName } from '../kb/taxonomy';
import { alertIssue } from '../alerts/notify';

export type RunKind = 'scheduled' | 'manual' | 'backfill' | 'reanalyse';
export interface RunOptions { kind: RunKind; by?: string; mailboxIds?: number[]; source?: MailSource; backfill?: { from: string; to: string } }

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export function ledgerKey(m: { internetMessageId: string | null; from: string; subject: string; sentAt: Date; body: string }) {
	if (m.internetMessageId) return `imid:${m.internetMessageId.trim().toLowerCase()}`;
	return `hash:${sha(`${m.from.toLowerCase()}|${m.subject}|${m.sentAt.toISOString()}|${sha(m.body)}`)}`;
}

export const runState = { active: new Set<number>(), lastRunAt: null as string | null };

interface Stats { fetched: number; new: number; skipped_duplicate: number; skipped_excluded: number; skipped_out_of_window: number; analysed: number; no_issue: number; needs_review: number; failed: number; issues_created: number; issues_updated: number; working_created: number; rejected: number; alerts: number }
const emptyStats = (): Stats => ({ fetched: 0, new: 0, skipped_duplicate: 0, skipped_excluded: 0, skipped_out_of_window: 0, analysed: 0, no_issue: 0, needs_review: 0, failed: 0, issues_created: 0, issues_updated: 0, working_created: 0, rejected: 0, alerts: 0 });

async function logEmail(runId: number, mailboxId: number, emailId: number | null, key: string, subject: string, status: string, reason = '') {
	await q('insert into email_log (run_id, mailbox_id, email_id, ledger_key, subject, status, reason) values ($1,$2,$3,$4,$5,$6,$7)', [runId, mailboxId, emailId, key, subject.slice(0, 300), status, reason.slice(0, 500)]);
}

export async function runAnalysis(opts: RunOptions): Promise<{ runId: number; stats: Stats; status: string }> {
	const s = await getSettings();
	const source = opts.source || graphSource;
	const boxes = await q<any>(`select * from mailboxes where enabled ${opts.kind === 'scheduled' ? 'and not paused' : ''} ${opts.mailboxIds?.length ? 'and id = any($1::int[])' : ''} order by id`, opts.mailboxIds?.length ? [opts.mailboxIds] : []);
	const run = (await one<{ id: number }>('insert into runs (kind, mailboxes, started_by) values ($1,$2,$3) returning id', [opts.kind, boxes.map((b) => b.address), opts.by || 'system']))!;
	const stats = emptyStats();
	const errors: string[] = [];
	const window = currentWindow(s.general.timezone, s.analysis.windowDays);
	for (const mb of boxes) {
		const lock = await getPool().connect();
		try {
			const got = (await lock.query('select pg_try_advisory_lock(7100, $1) ok', [mb.id])).rows[0].ok;
			if (!got) { errors.push(`${mb.address}: another run is using this mailbox`); continue; }
			runState.active.add(mb.id);
			try {
				await processMailbox(mb, source, window, opts, run.id, stats);
				await q('update mailboxes set last_run_at=now(), last_success_at=now(), last_error=null where id=$1', [mb.id]);
			} catch (e: any) {
				errors.push(`${mb.address}: ${e.message}`);
				await q('update mailboxes set last_run_at=now(), last_error=$2 where id=$1', [mb.id, String(e.message).slice(0, 500)]);
				await logError(e.status ? 'graph' : 'job', `${mb.address}: ${e.message}`, null, run.id);
			} finally {
				runState.active.delete(mb.id);
				await lock.query('select pg_advisory_unlock(7100, $1)', [mb.id]).catch(() => {});
			}
		} finally {
			lock.release();
		}
	}
	const usage = await one<any>('select coalesce(sum(tokens_in),0)::bigint tin, coalesce(sum(tokens_out),0)::bigint tout, coalesce(sum(cost),0) cost from llm_usage where run_id=$1', [run.id]);
	const status = errors.length ? (errors.length >= boxes.length && boxes.length ? 'failed' : 'partial') : 'ok';
	await q('update runs set finished_at=now(), status=$2, stats=$3, error=$4, tokens_in=$5, tokens_out=$6, cost=$7 where id=$1', [run.id, status, stats, errors.join('\n') || null, usage.tin, usage.tout, usage.cost]);
	runState.lastRunAt = new Date().toISOString();
	return { runId: run.id, stats, status };
}

async function processMailbox(mb: any, source: MailSource, window: Window, opts: RunOptions, runId: number, stats: Stats) {
	const s = await getSettings();
	const tz = s.general.timezone;
	let since = window.startUtc;
	let until: Date | undefined;
	if (opts.kind === 'backfill' && opts.backfill) {
		// Backfill never touches Current: the range ends before the current window starts
		const lastDay = opts.backfill.to < window.firstDay ? opts.backfill.to : addDays(window.firstDay, -1);
		if (opts.backfill.from > lastDay) return;
		since = startOfDay(opts.backfill.from, tz);
		until = startOfDay(addDays(lastDay, 1), tz);
	} else if (mb.last_cursor && new Date(mb.last_cursor) < since) {
		// Emails that arrived while we were not running and are now older than D-1 are never analysed: log them
		const from = new Date(Math.max(new Date(mb.last_cursor).getTime(), since.getTime() - s.analysis.outageLookbackDays * 86400_000));
		const missed = await source.list(mb.address, mb.folders?.length ? mb.folders : s.analysis.folders, from, since);
		for (const m of missed) await registerOutOfWindow(m, mb, runId, tz, stats);
	}
	const msgs = await source.list(mb.address, mb.folders?.length ? mb.folders : s.analysis.folders, since, until);
	stats.fetched += msgs.length;
	// group by conversation: conversations run in parallel, messages within one run in order
	const groups = new Map<string, SourceMessage[]>();
	for (const m of msgs) { const k = m.conversationId || m.graphId; groups.set(k, [...(groups.get(k) || []), m]); }
	const queue = [...groups.values()];
	const worker = async () => {
		for (let g = queue.shift(); g; g = queue.shift()) for (const m of g) await processMessage(m, mb, source, window, opts, runId, stats);
	};
	await Promise.all(Array.from({ length: Math.max(1, s.analysis.concurrency) }, worker));
	const newest = msgs.reduce((a, m) => (m.receivedAt > a ? m.receivedAt : a), new Date(0));
	if (opts.kind !== 'backfill' && newest.getTime() > 0) await q('update mailboxes set last_cursor=greatest(coalesce(last_cursor, $2), $2) where id=$1', [mb.id, newest]);
}

async function registerOutOfWindow(m: SourceMessage, mb: any, runId: number, tz: string, stats: Stats) {
	const key = ledgerKey(m);
	const ins = await one<{ id: number }>(`insert into processed_emails (ledger_key, internet_message_id, content_hash, conversation_id, first_mailbox_id, received_at, email_day, subject, sender, sender_name, web_link, status, reason, run_id)
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'skipped_out_of_window','Older than D-1 when first seen',$12) on conflict (ledger_key) do nothing returning id`,
		[key, m.internetMessageId, sha(m.body), m.conversationId, mb.id, m.receivedAt, dayIn(m.receivedAt, tz), m.subject.slice(0, 500), m.from, m.fromName, m.webLink, runId]);
	if (!ins) return;
	await q('insert into email_mailbox_links (email_id, mailbox_id, graph_id, web_link) values ($1,$2,$3,$4) on conflict do nothing', [ins.id, mb.id, m.graphId, m.webLink]);
	stats.skipped_out_of_window++;
	await logEmail(runId, mb.id, ins.id, key, m.subject, 'skipped_out_of_window', 'Older than D-1 when first seen');
}

function excluded(m: SourceMessage, ex: { senders: string[]; domains: string[]; subjects: string[]; bodyPatterns: string[] }): string | null {
	const from = m.from.toLowerCase();
	for (const p of ex.senders) if (p && from.includes(p.toLowerCase())) return `sender matches "${p}"`;
	const dom = from.split('@')[1] || '';
	for (const d of ex.domains) if (d && (dom === d.toLowerCase().replace(/^@/, '') || dom.endsWith(`.${d.toLowerCase().replace(/^@/, '')}`))) return `domain ${d}`;
	for (const p of ex.subjects) { try { if (p && new RegExp(p, 'i').test(m.subject)) return `subject matches /${p}/`; } catch { /* bad pattern */ } }
	const body = m.body.toLowerCase();
	for (const p of ex.bodyPatterns) if (p && body.includes(p.toLowerCase())) return `body contains "${p}"`;
	return null;
}

export async function processMessage(m: SourceMessage, mb: any, source: MailSource, window: Window, opts: RunOptions, runId: number, stats: Stats) {
	const s = await getSettings();
	const tz = s.general.timezone;
	const key = ledgerKey(m);
	const emailDay = dayIn(m.receivedAt, tz);
	let row = await one<{ id: number }>(`insert into processed_emails (ledger_key, internet_message_id, content_hash, conversation_id, first_mailbox_id, received_at, email_day, subject, sender, sender_name, web_link, status, run_id)
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending',$12) on conflict (ledger_key) do nothing returning id`,
		[key, m.internetMessageId, sha(m.body), m.conversationId, mb.id, m.receivedAt, emailDay, m.subject.slice(0, 500), m.from, m.fromName, m.webLink, runId]);
	if (!row) {
		const ex = await one<any>('select id, status, attempts from processed_emails where ledger_key=$1', [key]);
		await q('insert into email_mailbox_links (email_id, mailbox_id, graph_id, web_link) values ($1,$2,$3,$4) on conflict do nothing', [ex.id, mb.id, m.graphId, m.webLink]);
		const retry = (opts.kind === 'backfill' && ex.status === 'skipped_out_of_window') || (ex.status === 'analysis_failed' && ex.attempts < 3) || (opts.kind === 'reanalyse');
		if (!retry) { stats.skipped_duplicate++; await logEmail(runId, mb.id, ex.id, key, m.subject, 'skipped_duplicate', `Already ${ex.status}`); return; }
		row = { id: ex.id };
		await q("update processed_emails set status='pending', run_id=$2 where id=$1", [ex.id, runId]);
	}
	stats.new++;
	await q('insert into email_mailbox_links (email_id, mailbox_id, graph_id, web_link) values ($1,$2,$3,$4) on conflict do nothing', [row.id, mb.id, m.graphId, m.webLink]);
	const setStatus = async (status: string, reason = '') => {
		await q('update processed_emails set status=$2, reason=$3, analysed_at=now(), attempts=attempts+1 where id=$1', [row!.id, status, reason.slice(0, 500)]);
		await logEmail(runId, mb.id, row!.id, key, m.subject, status, reason);
	};
	if (opts.kind !== 'backfill' && emailDay < window.firstDay) { stats.skipped_out_of_window++; await setStatus('skipped_out_of_window', `Email day ${emailDay} is before ${window.firstDay}`); return; }
	const why = excluded(m, s.exclusions);
	if (why) { stats.skipped_excluded++; await setStatus('skipped_excluded', why); return; }
	await q(`insert into thread_cache (email_id, conversation_id, received_at, sender, subject, body, expires_at) values ($1,$2,$3,$4,$5,$6, now() + ($7 || ' hours')::interval)
		on conflict (email_id) do update set body=excluded.body, expires_at=excluded.expires_at`, [row.id, m.conversationId, m.receivedAt, m.from, m.subject, m.body.slice(0, 60_000), s.retention.threadCacheHours]);
	try {
		const out = await analyseEmail(row.id, m, mb, source, window, { runId, mailboxId: mb.id }, opts.kind === 'backfill');
		stats.issues_created += out.created;
		stats.issues_updated += out.updated;
		stats.working_created += out.working;
		stats.rejected += out.rejected;
		stats.alerts += out.alerts;
		if (out.created + out.updated + out.working > 0) { stats.analysed++; await setStatus('analysed', `${out.created} new, ${out.updated} updated, ${out.working} working-well, ${out.review} for review, ${out.rejected} rejected`); }
		else if (out.review > 0) { stats.needs_review++; await setStatus('needs_review', `${out.review} item(s) for review, ${out.rejected} rejected`); }
		else { stats.no_issue++; await setStatus('no_issue', out.rejected ? `${out.rejected} candidate(s) rejected by verification` : ''); }
	} catch (e: any) {
		stats.failed++;
		await setStatus('analysis_failed', e.message);
		if (!(e instanceof AiUnavailable)) await logError('llm', `Email ${row.id}: ${e.message}`, null, runId);
	}
}

/** Model call with one retry when the JSON fails validation. */
async function extract(system: string, prompt: string, ctx: CallContext): Promise<Extraction> {
	const tax = await taxonomyNames();
	const schema = extractionSchema(tax.categories, tax.departments);
	let lastErr: string[] = [];
	for (let attempt = 0; attempt < 2; attempt++) {
		const p = attempt ? `${prompt}\n\nYour previous answer was invalid: ${lastErr.slice(0, 8).join('; ')}. Answer again following the schema exactly.` : prompt;
		const r = await aiJson<Extraction>({ purpose: 'extract', system, prompt: p, schema, maxTokens: 4000, ctx });
		const d = r.data || ({} as any);
		d.issues = d.issues || [];
		d.working = d.working || [];
		lastErr = validateExtraction(d, tax.categories, tax.departments);
		if (!lastErr.length) return d;
	}
	throw new Error(`Model output failed validation twice: ${lastErr.slice(0, 5).join('; ')}`);
}

export interface AnalyseResult { created: number; updated: number; working: number; review: number; rejected: number; alerts: number; issueIds: number[]; workingIds: number[] }

export async function analyseEmail(emailId: number, m: SourceMessage, mb: any, source: MailSource | null, window: Window, ctx: CallContext, backfill = false, dryRun = false, promptBody?: string): Promise<AnalyseResult & { extraction?: Extraction; verdicts?: any[] }> {
	const s = await getSettings();
	const res: AnalyseResult & { verdicts: any[] } = { created: 0, updated: 0, working: 0, review: 0, rejected: 0, alerts: 0, issueIds: [], workingIds: [], verdicts: [] };
	const newText = newPartOfReply(m.body);
	// thread context: cached text first, then Graph
	let thread: ThreadMsg[] = [];
	if (m.conversationId) {
		thread = (await q<any>('select sender, received_at, subject, body from thread_cache where conversation_id=$1 and received_at < $2 and email_id <> $3 order by received_at desc limit 10', [m.conversationId, m.receivedAt, emailId]))
			.reverse().map((t) => ({ from: t.sender, at: new Date(t.received_at), subject: t.subject, body: newPartOfReply(t.body) }));
		if (!thread.length && source) {
			try { thread = (await source.thread(mb.address, m.conversationId, m.receivedAt, 8)).map((t) => ({ from: t.from, at: t.receivedAt, subject: t.subject, body: newPartOfReply(t.body) })); } catch (e: any) { await logError('graph', `Thread context: ${e.message}`, null, ctx.runId, 'warn'); }
		}
	}
	const priorInThread = m.conversationId ? (await one<{ n: number }>('select count(*)::int n from processed_emails where conversation_id=$1 and received_at < $2', [m.conversationId, m.receivedAt]))!.n : 0;
	const entities = await relevantEntities(`${m.subject}\n${m.body}`, m.from);
	const openIssues = await q<any>(`select i.id::text id, i.title, c.name category, coalesce(cu.name, i.customer_raw) customer, (select coalesce(jsonb_agg(v->>'reg'), '[]') from jsonb_array_elements(i.vehicles) v) vehicles,
			i.status, i.email_day::text, (i.conversation_id is not null and i.conversation_id = $2) same_thread, (i.email_day < $1::date) historical
		from issues i left join categories c on c.id=i.category_id left join customers cu on cu.id=i.customer_id
		where i.merged_into is null and not i.false_positive and i.verification='verified'
		  and ((i.email_day >= $1::date and i.status in ('open','acknowledged','in_progress')) or (i.conversation_id = $2))
		order by (i.conversation_id = $2) desc nulls last, i.last_activity_at desc limit 30`, [window.firstDay, m.conversationId || '']);
	const custNames = entities.customers.map((c: any) => c.name);
	const resolvedMemory = custNames.length ? await q<any>(`select i.title, c.name category, i.criticality, d.name department from issues i left join categories c on c.id=i.category_id left join departments d on d.id=i.department_id
		left join customers cu on cu.id=i.customer_id where i.status='resolved' and cu.name = any($1) order by i.resolved_at desc nulls last limit 5`, [custNames]) : [];
	const prompt = promptBody || (await livePrompt('extractor')).body;
	const system = await renderSystem(prompt);
	const email = { subject: m.subject, from: m.from, fromName: m.fromName, mailbox: mb.address, receivedAt: m.receivedAt, body: newText };
	const user = buildUserPrompt({ email, thread, openIssues: openIssues.map(({ historical, ...o }) => ({ ...o, ...(historical ? { historical: true } : {}) })), entities, resolvedMemory, maxTokens: s.analysis.maxThreadTokens });
	const x = await extract(system, user, ctx);
	if (dryRun) (res as any).extraction = x;
	const emailBlock = user.slice(user.indexOf('<<EMAIL>>'), user.indexOf('<</EMAIL>>') + 10);
	const evidenceText = `${m.subject}\n${newText}`;
	const fullText = `${m.subject}\n${m.body}`;

	for (const c of x.issues) {
		const g = await groundEntities(c, fullText, m.from, s.vehicles.patterns);
		const v = await verifyIssue(c, g, { newText: evidenceText, emailBlock }, ctx);
		res.verdicts.push({ kind: 'issue', candidate: c, verdict: v });
		if (dryRun) continue;
		if (v.verdict === 'rejected') { res.rejected++; await recordVerification(emailId, 'issue', null, c, v); continue; }
		const out = await storeIssue(c, g, v, { emailId, m, mb, window, openIds: new Set(openIssues.map((o) => o.id)), backfill, priorInThread, runId: ctx.runId || null });
		await recordVerification(emailId, 'issue', out.issueId, c, v);
		res.issueIds.push(out.issueId);
		if (v.verdict === 'needs_review' && out.action === 'created') res.review++;
		else if (out.action === 'created') res.created++;
		else res.updated++;
		if (out.alert) res.alerts++;
	}
	for (const w of x.working) {
		const g = await groundEntities({ customer: w.customer, vehicle_numbers: w.vehicle_numbers }, fullText, m.from, s.vehicles.patterns);
		const v = await verifyWorking(w, g, { newText: evidenceText, emailBlock }, ctx);
		res.verdicts.push({ kind: 'working', candidate: w, verdict: v });
		if (dryRun) continue;
		if (v.verdict === 'rejected') { res.rejected++; await recordVerification(emailId, 'working', null, w, v); continue; }
		const id = await storeWorking(w, g, v, { emailId, m, mb, backfill });
		await recordVerification(emailId, 'working', id, w, v);
		res.workingIds.push(id);
		if (v.verdict === 'verified') res.working++;
		else res.review++;
	}
	return res;
}

export async function addEvent(c: pg.PoolClient | null, issueId: number, actor: string, type: string, before: unknown, after: unknown, reason = '') {
	const sql = 'insert into issue_events (issue_id, actor, type, before, after, reason) values ($1,$2,$3,$4,$5,$6)';
	const params = [issueId, actor, type, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), reason];
	if (c) await c.query(sql, params); else await q(sql, params);
}

interface StoreCtx { emailId: number; m: SourceMessage; mb: any; window: Window; openIds: Set<string>; backfill: boolean; priorInThread: number; runId: number | null }

async function storeIssue(c: CandidateIssue, g: GroundedEntities, v: Verdict, sc: StoreCtx): Promise<{ issueId: number; action: 'created' | 'updated'; alert: boolean }> {
	const s = await getSettings();
	const cat = (await categoryByName(c.category)) || (await categoryByName('Other'));
	const sub = c.sub_category && cat ? await categoryByName(c.sub_category, cat.id) : null;
	const route = await routeDepartment({ llmDepartment: c.department, mailboxId: sc.mb.id, senderEmail: sc.m.from, subject: sc.m.subject, body: sc.m.body, categoryId: cat?.id || null });
	const llmLevel = (v.criticality || c.criticality) as Level;
	const vehicleIds = g.vehicles.filter((x) => x.vehicle_id).map((x) => x.vehicle_id!) as number[];
	let alertKind: 'critical' | 'reescalation' | null = null;
	const result = await tx(async (cl) => {
		await cl.query('select pg_advisory_xact_lock(7200, hashtext($1))', [sc.m.conversationId || `email:${sc.emailId}`]);
		// follow-up target: the model's pick (must be one we listed), else the single open issue on this thread with the same category
		let targetId: number | null = c.is_followup_of_existing_issue && sc.openIds.has(String(c.is_followup_of_existing_issue)) ? Number(c.is_followup_of_existing_issue) : null;
		if (!targetId && sc.m.conversationId) {
			const same = (await cl.query(`select id from issues where conversation_id=$1 and category_id is not distinct from $2 and merged_into is null and not false_positive and status in ('open','acknowledged','in_progress') and verification='verified'`, [sc.m.conversationId, cat?.id || null])).rows;
			if (same.length === 1) targetId = same[0].id;
		}
		let target: any = null;
		if (targetId) {
			target = (await cl.query('select * from issues where id=$1 for update', [targetId])).rows[0];
			while (target?.merged_into) target = (await cl.query('select * from issues where id=$1 for update', [target.merged_into])).rows[0];
		}
		const targetCurrent = target && !sc.backfill && target.email_day >= sc.window.firstDay && !target.false_positive;
		if (target && targetCurrent && v.verdict === 'verified') {
			// update the open issue instead of creating a duplicate
			const followups = target.followup_count + 1;
			const base = higher(target.base_criticality, llmLevel);
			const esc = await escalationRules({ issueId: target.id, customerId: target.customer_id, keyAccount: g.customer.keyAccount || false, vehicleIds: (target.vehicles || []).map((x: any) => x.vehicle_id).filter(Boolean), partyId: target.party_id, followupCount: followups, status: target.status });
			const level = applyEscalation(base, esc);
			const mergedVehicles = [...target.vehicles];
			for (const x of g.vehicles) if (!mergedVehicles.some((y: any) => y.reg === x.reg)) mergedVehicles.push(x);
			await cl.query(`update issues set followup_count=$2, last_activity_at=greatest(last_activity_at,$3), base_criticality=$4, criticality=$5, escalations=$6, vehicles=$7,
				customer_id=coalesce(customer_id,$8), customer_verified=customer_verified or $9, deadline=coalesce($10, deadline), updated_at=now() where id=$1`,
				[target.id, followups, sc.m.receivedAt, base, level, JSON.stringify(esc), JSON.stringify(mergedVehicles), g.customer.id, g.customer.verified, c.deadline_mentioned?.slice(0, 10) || null]);
			await cl.query('insert into issue_emails (issue_id, email_id, role, evidence_quote) values ($1,$2,$3,$4) on conflict do nothing', [target.id, sc.emailId, 'followup', c.evidence_quote.slice(0, 600)]);
			await addEvent(cl, target.id, 'system', 'followup', null, { email_id: sc.emailId, evidence: c.evidence_quote }, `New email on this issue (${followups + 1} so far)`);
			if (level !== target.criticality) {
				await addEvent(cl, target.id, 'system', 'criticality', { criticality: target.criticality }, { criticality: level }, esc.length ? `Escalated: ${esc.map((e) => e.detail).join('; ')}` : 'Re-rated from the new email');
				if (level === 'Critical' && target.criticality !== 'Critical') alertKind = 'reescalation';
			}
			return { issueId: target.id as number, action: 'updated' as const };
		}
		const esc = await escalationRules({ customerId: g.customer.id, keyAccount: g.customer.keyAccount || false, vehicleIds, partyId: g.party.id, followupCount: sc.priorInThread });
		const level = applyEscalation(llmLevel, esc);
		const ins = (await cl.query(`insert into issues (title, summary, category_id, sub_category_id, criticality, base_criticality, criticality_reason, escalations, department_id, department_source,
				customer_id, customer_raw, customer_verified, vehicles, party_id, party_type, party_raw, party_verified, needs_entity_confirmation, action_required, deadline, evidence_quote,
				confidence, verification, origin_email_id, conversation_id, email_day, first_email_at, last_activity_at, recurring_of, backfill, moved_to_historical_at)
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$28,$29,$30, case when $30 then now() else null end) returning id`,
			[c.title.slice(0, 200), c.summary, cat?.id || null, sub?.id || null, level, llmLevel, c.criticality_reason, JSON.stringify(esc), route.departmentId, route.source,
				g.customer.id, g.customer.raw, g.customer.verified, JSON.stringify(g.vehicles), g.party.id, g.party.type, g.party.raw, g.party.verified, g.needsConfirmation, c.action_required,
				c.deadline_mentioned?.slice(0, 10) || null, c.evidence_quote.slice(0, 600), v.finalConfidence.toFixed(3), v.verdict, sc.emailId, sc.m.conversationId, dayIn(sc.m.receivedAt, s.general.timezone), sc.m.receivedAt,
				target && !targetCurrent ? target.id : null, sc.backfill])).rows[0];
		await cl.query('insert into issue_emails (issue_id, email_id, role, evidence_quote) values ($1,$2,$3,$4)', [ins.id, sc.emailId, 'origin', c.evidence_quote.slice(0, 600)]);
		await addEvent(cl, ins.id, 'system', 'created', null, { criticality: level, department_source: route.source, verification: v.verdict }, v.reason);
		if (esc.length) await addEvent(cl, ins.id, 'system', 'escalated', { criticality: llmLevel }, { criticality: level, rules: esc }, esc.map((e) => e.detail).join('; '));
		if (target && !targetCurrent) {
			await cl.query("insert into issue_links (issue_id, linked_issue_id, kind) values ($1,$2,'recurring') on conflict do nothing", [ins.id, target.id]);
			await addEvent(cl, ins.id, 'system', 'recurring', null, { previous_issue: target.id, previous_day: target.email_day }, `Recurring: previously raised on ${target.email_day}`);
		}
		if (level === 'Critical' && v.verdict === 'verified' && !sc.backfill) alertKind = 'critical';
		return { issueId: ins.id as number, action: 'created' as const };
	});
	let alerted = false;
	if (alertKind) alerted = (await alertIssue(result.issueId, alertKind)) === 'sent';
	return { ...result, alert: alerted };
}

async function storeWorking(w: CandidateWorking, g: GroundedEntities, v: Verdict, sc: { emailId: number; m: SourceMessage; mb: any; backfill: boolean }): Promise<number> {
	const s = await getSettings();
	const route = await routeDepartment({ llmDepartment: w.department, mailboxId: sc.mb.id, senderEmail: sc.m.from, subject: sc.m.subject, body: sc.m.body, categoryId: null });
	const r = await one<{ id: number }>(`insert into working_signals (type, summary, department_id, customer_id, customer_raw, customer_verified, vehicles, evidence_quote, confidence, verification, email_id, email_day, backfill)
		values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning id`,
		[w.type, w.summary.slice(0, 300), route.departmentId, g.customer.id, g.customer.raw, g.customer.verified, JSON.stringify(g.vehicles), w.evidence_quote.slice(0, 600), v.finalConfidence.toFixed(3), v.verdict, sc.emailId, dayIn(sc.m.receivedAt, s.general.timezone), sc.backfill]);
	return r!.id;
}

/** Re-analyse one email by id (admin): needs its text in the short-lived cache, else Microsoft 365. */
export async function reanalyseEmail(emailId: number, by: string, source: MailSource = graphSource) {
	const e = await one<any>('select p.*, t.body, (select address from mailboxes where id=p.first_mailbox_id) address, (select graph_id from email_mailbox_links where email_id=p.id limit 1) graph_id from processed_emails p left join thread_cache t on t.email_id=p.id where p.id=$1', [emailId]);
	if (!e) throw new Error('Email not found');
	let body = e.body as string | null;
	if (!body) {
		const msgs = await source.list(e.address, (await getSettings()).analysis.folders, new Date(new Date(e.received_at).getTime() - 1000), new Date(new Date(e.received_at).getTime() + 1000));
		body = msgs.find((x) => ledgerKey(x) === e.ledger_key)?.body || null;
	}
	if (!body) throw new Error('The email text is no longer cached and could not be read from Microsoft 365');
	const s = await getSettings();
	const mb = await one<any>('select * from mailboxes where id=$1', [e.first_mailbox_id]);
	const run = (await one<{ id: number }>("insert into runs (kind, mailboxes, started_by) values ('reanalyse', $1, $2) returning id", [[mb.address], by]))!;
	const m: SourceMessage = { graphId: e.graph_id || '', internetMessageId: e.internet_message_id, conversationId: e.conversation_id, receivedAt: new Date(e.received_at), sentAt: new Date(e.received_at), from: e.sender, fromName: e.sender_name, to: [], cc: [], subject: e.subject, body, webLink: e.web_link, folder: 'inbox' };
	const window = currentWindow(s.general.timezone, s.analysis.windowDays);
	const out = await analyseEmail(e.id, m, mb, source, window, { runId: run.id, mailboxId: mb.id }, e.email_day < window.firstDay);
	await q("update processed_emails set status=$2, analysed_at=now() where id=$1", [e.id, out.created + out.updated + out.working ? 'analysed' : out.review ? 'needs_review' : 'no_issue']);
	await q("update runs set finished_at=now(), status='ok', stats=$2 where id=$1", [run.id, { reanalysed: e.id, ...out, verdicts: undefined }]);
	await audit(by, 'email.reanalyse', { entity: 'email', entityId: emailId, after: { created: out.created, updated: out.updated, working: out.working } });
	return out;
}


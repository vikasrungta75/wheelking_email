/** Append-only audit log and error log. */
import { q } from './db';

export async function audit(actor: string | null, action: string, o: { entity?: string; entityId?: string | number | null; before?: unknown; after?: unknown; reason?: string; ip?: string } = {}) {
	await q('insert into audit_log (actor, action, entity, entity_id, before, after, reason, ip) values ($1,$2,$3,$4,$5,$6,$7,$8)', [
		actor, action, o.entity || null, o.entityId == null ? null : String(o.entityId), o.before === undefined ? null : JSON.stringify(o.before), o.after === undefined ? null : JSON.stringify(o.after), o.reason || '', o.ip || null,
	]).catch((e) => console.error('[audit]', e.message));
}

export async function logError(source: 'graph' | 'llm' | 'alert' | 'job' | 'api' | 'auth', message: string, detail?: unknown, runId?: number | null, level: 'error' | 'warn' | 'info' = 'error') {
	if (level === 'error') console.error(`[${source}] ${message}`);
	await q('insert into error_log (source, level, message, detail, run_id) values ($1,$2,$3,$4,$5)', [source, level, message.slice(0, 2000), detail === undefined ? null : JSON.stringify(detail), runId || null]).catch(() => {});
}

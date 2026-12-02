/**
 * The AI reads every report email (skill "How to read a report email" plus the knowledge documents).
 *
 * The rules read each email first, the moment it arrives (subject fields, one line per table row): that is fast,
 * free and exact, and the counts and persistent issues are built on it. Then the AI reads the same email:
 *   - it writes a one-sentence summary, a red/amber/green severity with the reason, the lines that stand out
 *     and any errors in the data (shown on the email, the report and the daily briefing)
 *   - it checks the rules: line count, column names, identifying column, team/division/person. Where it
 *     disagrees, an "AI check" is opened on the Rules page with a suggested fix
 *   - where the rules found no lines but the email has a table, the AI's lines are stored instead
 * An email identical to one already read (same report, same body) reuses that reading without a new AI call.
 * Report emails older than Settings → AI → "read back" days (before the newest email) are left to the rules,
 * so loading months of history does not run up the AI bill.
 */
import { q, one } from '../db';
import { getSettings } from '../settings';
import { aiJson, AiPaused, aiAvailable } from '../ai/llm';
import { contextFor } from '../kb/kb';
import { dataNow } from './alerts';
import { localDay } from '../mail/ingest';
import { getRules, dimensionsOf, isIgnoredKey, reapplyDimensions } from '../rules';
import { refreshEntityKeys, resetFamilies } from './families';

export interface ReportReading {
	report_name: string;
	matches_catalogue: boolean;
	team: string;
	division: string;
	person: string;
	count_stated: number | null;
	lines_found: number;
	columns: string[];
	identifying_column: string;
	summary: string;
	severity: 'red' | 'amber' | 'green';
	severity_reason: string;
	notable: { item: string; why: string }[];
	data_errors: string[];
	items: { key: string; customer?: string; truck?: string; trailer?: string; driver?: string; location?: string; status?: string }[];
}

const str = { type: 'string' };
const SCHEMA = {
	type: 'object',
	properties: {
		report_name: str,
		matches_catalogue: { type: 'boolean' },
		team: str, division: str, person: str,
		count_stated: { type: ['integer', 'null'] },
		lines_found: { type: 'integer' },
		columns: { type: 'array', items: str },
		identifying_column: str,
		summary: str,
		severity: { type: 'string', enum: ['red', 'amber', 'green'] },
		severity_reason: str,
		notable: { type: 'array', items: { type: 'object', properties: { item: str, why: str }, required: ['item', 'why'] } },
		data_errors: { type: 'array', items: str },
		items: { type: 'array', items: { type: 'object', properties: { key: str, customer: str, truck: str, trailer: str, driver: str, location: str, status: str }, required: ['key'] } },
	},
	required: ['report_name', 'matches_catalogue', 'team', 'division', 'person', 'count_stated', 'lines_found', 'columns', 'identifying_column', 'summary', 'severity', 'severity_reason', 'notable', 'data_errors', 'items'],
};

/** Opens (or adds to) a check where the AI and the rules disagree. A check the admin dismissed stays dismissed. */
async function openCheck(family: string, kind: string, detail: string, rulesValue: string | null, aiValue: string | null, messageId: number, suggestion: any = null) {
	const dismissed = await one('select 1 from ai_checks where family_key=$1 and kind=$2 and resolution=$3 limit 1', [family, kind, 'dismissed']);
	if (dismissed) return;
	await q(`insert into ai_checks (family_key, kind, detail, rules_value, ai_value, message_id, suggestion) values ($1,$2,$3,$4,$5,$6,$7)
		on conflict (family_key, kind) where resolved_at is null do update set occurrences = ai_checks.occurrences + 1, last_seen = now(),
			detail = excluded.detail, rules_value = excluded.rules_value, ai_value = excluded.ai_value, message_id = excluded.message_id, suggestion = coalesce(excluded.suggestion, ai_checks.suggestion)`,
		[family, kind, detail.slice(0, 1000), rulesValue?.slice(0, 500) ?? null, aiValue?.slice(0, 500) ?? null, messageId, suggestion]);
}

const norm = (v: string | null | undefined) => (v || '').toUpperCase().replace(/[^A-Z0-9&()]/g, '');

async function compare(m: any, fam: any, r: ReportReading) {
	const rulesLines = m.row_count || 0;
	if (r.lines_found !== rulesLines && Math.abs(r.lines_found - rulesLines) >= Math.max(1, rulesLines * 0.05)) {
		await openCheck(fam.key, 'line_count', `The rules found ${rulesLines} line(s); the AI counted ${r.lines_found}.`, String(rulesLines), String(r.lines_found), m.id);
	}
	const generic = !fam.columns?.length || fam.columns.some((c: string) => /^Column \d+$/.test(c));
	const cleanCols = (r.columns || []).map((c) => String(c).trim()).filter(Boolean);
	if (generic && cleanCols.length && (!fam.columns?.length || cleanCols.length === fam.columns.length)) {
		await openCheck(fam.key, 'column_names', `The rules could not split the column names; the AI read: ${cleanCols.join(' | ')}`, (fam.columns || []).join(' | '), cleanCols.join(' | '), m.id, { columns: cleanCols });
	}
	const aiId = (r.identifying_column || '').trim();
	const cols = cleanCols.length ? cleanCols : fam.columns || [];
	if (aiId && fam.kind === 'exception' && norm(aiId) !== norm(fam.entity_column) && (cols.some((c: string) => norm(c) === norm(aiId)))) {
		await openCheck(fam.key, 'identifying_column', `Lines are keyed by "${fam.entity_column || 'nothing'}"; the AI says each line is about "${aiId}".`, fam.entity_column || '', aiId, m.id, { entity_column: aiId });
	}
	if (r.team && norm(r.team) !== norm(m.team)) await openCheck(fam.key, 'team', `Subject read as team "${m.team || '—'}"; the AI read "${r.team}". Subject: ${m.subject}`, m.team || '', r.team, m.id);
	if (r.person && norm(r.person) !== norm(m.person) && !norm(m.person).includes(norm(r.person))) await openCheck(fam.key, 'person', `Subject read as person "${m.person || '—'}"; the AI read "${r.person}". Subject: ${m.subject}`, m.person || '', r.person, m.id);
	if (r.matches_catalogue === false) await openCheck(fam.key, 'report_kind', `The AI reads this email as "${r.report_name}", not "${fam.name}". Subject: ${m.subject}`, fam.name, r.report_name, m.id);
}

/** Where the rules found no lines, the AI's lines are stored (marked source = ai). */
async function storeAiItems(m: any, fam: any, r: ReportReading) {
	if ((m.row_count || 0) > 0 || !r.items?.length) return 0;
	const s = await getSettings();
	const rules = await getRules();
	const day = localDay(new Date(m.sent_at), s.general.timezone);
	const items = r.items.slice(0, 100).filter((x) => x.key && !isIgnoredKey(x.key, rules));
	for (const it of items) {
		const cells: Record<string, string> = { Item: it.key };
		for (const [k, label] of [['customer', 'Customer'], ['truck', 'Truck'], ['trailer', 'Trailer'], ['driver', 'Driver'], ['location', 'Location'], ['status', 'Status']] as const) if (it[k]) cells[label] = String(it[k]);
		const d = dimensionsOf(cells, rules);
		await q(`insert into report_rows (message_id, family_key, sent_at, day, entity_key, team, division, cells, person, truck, trailer, driver, customer, location, source)
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'ai')`,
			[m.id, fam.key, m.sent_at, day, String(it.key).slice(0, 120), m.team, m.division, cells, m.person || d.person, d.truck, d.trailer, d.driver, d.customer, d.location]);
	}
	if (items.length) {
		await q('update messages set row_count=$2 where id=$1', [m.id, items.length]);
		await openCheck(fam.key, 'no_lines', `The rules found no lines in this report; the AI found ${items.length}. Check the table layout of this report.`, '0', String(items.length), m.id);
	}
	return items.length;
}

export async function readReport(id: number): Promise<'ai' | 'cached' | 'skipped'> {
	const m = await one<any>('select * from messages where id=$1', [id]);
	if (!m || !m.family_key || m.purged_at) { await q("update messages set ai_status='skipped' where id=$1", [id]); return 'skipped'; }
	const fam = await one<any>('select * from report_families where key=$1', [m.family_key]);
	if (!fam || !fam.ai_read || !fam.enabled) { await q("update messages set ai_status='skipped' where id=$1", [id]); return 'skipped'; }
	if (m.body_hash) {
		const same = await one<any>("select ai_reading, ai_model from messages where body_hash=$1 and ai_status='done' and id<>$2 order by ai_read_at desc limit 1", [m.body_hash, id]);
		if (same?.ai_reading) {
			await q("update messages set ai_status='cached', ai_reading=$2, ai_model=$3, ai_read_at=now() where id=$1", [id, same.ai_reading, same.ai_model]);
			return 'cached';
		}
	}
	const s = await getSettings();
	const lines = await q<any>('select entity_key from report_rows where message_id=$1 order by id limit 8', [id]);
	const prompt = [
		'Catalogue entry for this kind of report:',
		JSON.stringify({ name: fam.name, group: fam.category, kind: fam.kind, identifying_column: fam.entity_column, columns: fam.columns, description: fam.description, status_list: fam.status_list }),
		'',
		`What the rules found: team ${m.team || '—'}, division ${m.division || '—'}, person ${m.person || '—'}, count in subject ${m.subject_count ?? '—'}, ${m.row_count || 0} table line(s)${lines.length ? `, first keys: ${lines.map((l: any) => l.entity_key || '(none)').join(', ')}` : ''}.`,
		(m.row_count || 0) === 0 ? 'The rules found no lines: if the email has a table, list its lines in items.' : 'The rules found the lines: leave items empty.',
		'',
		`Sent: ${new Date(m.sent_at).toISOString()}`,
		`Subject: ${m.subject}`,
		'Body:',
		String(m.body_text || '').slice(0, 9000),
	].join('\n');
	const r = await aiJson<ReportReading>({
		purpose: 'report-reading',
		report: true,
		system: `You read the automated report emails of ${s.general.orgName} for its management.\n\n${await contextFor('reading')}`,
		prompt,
		schema: SCHEMA,
		maxTokens: (m.row_count || 0) === 0 ? 4000 : 1200,
	});
	const reading = r.data;
	reading.notable = (reading.notable || []).slice(0, 5);
	reading.data_errors = (reading.data_errors || []).slice(0, 5);
	await storeAiItems(m, fam, reading);
	if ((m.row_count || 0) > 0) reading.items = [];
	await q("update messages set ai_status='done', ai_reading=$2, ai_model=$3, ai_read_at=now() where id=$1", [id, reading, r.model]);
	await compare(m, fam, reading);
	return 'ai';
}

/** Reads waiting report emails, newest first, a few at a time, until the time budget runs out. */
export async function readPendingReports(budgetMs: number) {
	const s = await getSettings();
	const out = { read: 0, cached: 0, skipped: 0, left: 0 };
	if (s.ai.provider === 'rules' || !s.ai.readReports) return out;
	const now = await dataNow();
	const cutoff = new Date(now.getTime() - Math.max(0, s.ai.readBackDays) * 86400_000);
	const old = await q("update messages set ai_status='skipped' where ai_status='pending' and sent_at < $1 returning 1", [cutoff]);
	out.skipped += old.length;
	if (!(await aiAvailable())) { out.left = (await one<{ n: number }>("select count(*)::int n from messages where ai_status='pending'"))?.n || 0; return out; }
	const start = Date.now();
	const conc = Math.max(1, Math.min(8, s.ai.concurrency || 4));
	let stop = false;
	while (!stop && Date.now() - start < budgetMs) {
		// one email per distinct body at a time, so the copies wait and reuse its reading
		const ids = await q<{ id: number }>(`select id from (select distinct on (coalesce(body_hash, id::text)) id, sent_at from messages where ai_status='pending'
			order by coalesce(body_hash, id::text), sent_at desc) x order by sent_at desc limit $1`, [conc * 3]);
		if (!ids.length) break;
		const queue = [...ids];
		await Promise.all(Array.from({ length: conc }, async () => {
			while (!stop && queue.length && Date.now() - start < budgetMs) {
				const { id } = queue.shift()!;
				try {
					const res = await readReport(id);
					if (res === 'ai') out.read++; else if (res === 'cached') out.cached++; else out.skipped++;
				} catch (e: any) {
					if (e instanceof AiPaused) { stop = true; console.warn('[report-reading]', e.message); break; }
					console.error('[report-reading]', id, e.message);
					await q("update messages set ai_status='failed', ai_reading=$2 where id=$1", [id, { error: String(e.message).slice(0, 300) }]);
				}
			}
		}));
	}
	out.left = (await one<{ n: number }>("select count(*)::int n from messages where ai_status='pending'"))?.n || 0;
	return out;
}

/** Rules → AI checks → Accept: applies the AI's suggestion to the report rules. */
export async function acceptCheck(id: number, by: string) {
	const c = await one<any>('select * from ai_checks where id=$1', [id]);
	if (!c) throw new Error('Not found');
	if (c.kind === 'column_names' && c.suggestion?.columns?.length) {
		const fam = await one<any>('select columns from report_families where key=$1', [c.family_key]);
		const oldCols: string[] = fam?.columns?.length ? fam.columns : c.suggestion.columns.map((_: string, i: number) => `Column ${i + 1}`);
		const map = Object.fromEntries(oldCols.map((o, i) => [o, c.suggestion.columns[i] || o]));
		await q(`update report_rows set cells = (select coalesce(jsonb_object_agg(coalesce($2::jsonb->>k, k), v), '{}'::jsonb) from jsonb_each(cells) as e(k, v)) where family_key=$1`, [c.family_key, JSON.stringify(map)]);
		await q('update report_families set columns=$2 where key=$1', [c.family_key, JSON.stringify(c.suggestion.columns)]);
		const ent = await one<any>('select entity_column from report_families where key=$1', [c.family_key]);
		if (ent?.entity_column && map[ent.entity_column]) await q('update report_families set entity_column=$2 where key=$1', [c.family_key, map[ent.entity_column]]);
		await refreshEntityKeys(c.family_key);
		await reapplyDimensions(c.family_key);
	} else if (c.kind === 'identifying_column' && c.suggestion?.entity_column) {
		await q('update report_families set entity_column=$2 where key=$1', [c.family_key, c.suggestion.entity_column]);
		await refreshEntityKeys(c.family_key);
	}
	resetFamilies();
	await q("update ai_checks set resolved_at=now(), resolved_by=$2, resolution='accepted' where id=$1", [id, by]);
}

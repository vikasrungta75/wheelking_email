/** Report families held in memory (they are read on every ingested email). */
import { q } from '../db';
import { prettyName } from './categories';
import { getRules, groupFor, kindFor } from '../rules';

export interface Family {
	key: string;
	name: string;
	category: string;
	kind: 'exception' | 'kpi' | 'notice';
	action_required: boolean;
	entity_column: string | null;
	columns: string[];
	description: string;
	enabled: boolean;
	source: string;
	status_list: boolean;
	stuck_days: number | null;
	ai_read: boolean;
}

let cache: Map<string, Family> | null = null;

export async function families(): Promise<Map<string, Family>> {
	if (!cache) {
		const rows = await q<Family>('select key, name, category, kind, action_required, entity_column, columns, description, enabled, source, status_list, stuck_days, ai_read from report_families');
		cache = new Map(rows.map((r) => [r.key, r]));
	}
	return cache;
}
export const resetFamilies = () => { cache = null; };

/** A report family seen for the first time is added with a best guess; the AI names it later (Settings → AI). */
export async function ensureFamily(key: string, responseRequired: boolean): Promise<Family> {
	const m = await families();
	const f = m.get(key);
	if (f) {
		if (responseRequired && !f.action_required) {
			f.action_required = true;
			await q('update report_families set action_required=true where key=$1', [key]);
		}
		return f;
	}
	const rules = await getRules();
	const nf: Family = {
		key,
		name: prettyName(key),
		category: groupFor(key, rules),
		kind: kindFor(key, responseRequired, rules),
		action_required: responseRequired,
		entity_column: null,
		columns: [],
		description: '',
		enabled: true,
		source: 'auto',
		status_list: false,
		stuck_days: null,
		ai_read: true,
	};
	await q(`insert into report_families (key, name, category, kind, action_required, source) values ($1,$2,$3,$4,$5,'auto') on conflict do nothing`,
		[nf.key, nf.name, nf.category, nf.kind, nf.action_required]);
	m.set(key, nf);
	return nf;
}

export async function setFamilyColumns(key: string, columns: string[], entityColumn: string | null) {
	const f = (await families()).get(key);
	if (f) { f.columns = columns; if (!f.entity_column) f.entity_column = entityColumn; }
	await q('update report_families set columns=$2, entity_column=coalesce(entity_column,$3) where key=$1', [key, JSON.stringify(columns), entityColumn]);
}

/** After the identifying column of a family changes: set each stored line's key from its cells. */
export async function refreshEntityKeys(key: string) {
	const f = await q<{ entity_column: string | null }>('select entity_column from report_families where key=$1', [key]);
	const col = f[0]?.entity_column;
	await q(`update report_rows set entity_key = case when $2::text is null then null else nullif(left(cells->>$2::text, 120), '') end where family_key=$1`, [key, col || null]);
}

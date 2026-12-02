/**
 * Rules: everything the rules engine uses to read a report email, kept in the database and editable in the app
 * (Rules page). The AI reads every report email as well (analysis/reportReading.ts) and flags where it disagrees
 * with these rules, so they can be corrected.
 *
 *   recognition   which emails are system reports (senders, body markers)
 *   groups        which group a new kind of report goes into, from its name
 *   kinds         exception (someone must act), kpi (figures to read) or notice
 *   identifying   which column identifies the item on each line (order, probill, truck, T-Check …)
 *   dimensions    which columns hold the truck, trailer, driver, customer, location and dispatcher, for the
 *                 repeat offenders report
 *   ignore        identifying values that are not items (Total, Count …)
 *
 * Per-report rules (identifying column, status list, stuck days, alert, AI reading) are on each report family.
 */
import { q, getPool } from './db';

export interface DimensionColumns { truck: string[]; trailer: string[]; driver: string[]; customer: string[]; location: string[]; person: string[] }
export interface RulesConfig {
	systemMarkers: string[];
	groupRules: { pattern: string; group: string }[];
	kpiPattern: string;
	exceptionPattern: string;
	identifyingColumns: string[];
	dimensions: DimensionColumns;
	ignoreKeys: string;
	/** placeholder values in the TMS (DUMMY TRUCK, FAKE FAKE) not counted as a truck, driver … in repeat offenders */
	placeholderValues: string;
}

export const DEFAULT_RULES: RulesConfig = {
	systemMarkers: ['this is a system generated mail', 'do not reply to this email'],
	groupRules: [
		{ pattern: 'error email|bot stopped', group: 'system' },
		{ pattern: '^(weekly|monthly|quarterly|semi annual|daily)\\b|on time performance|utili[sz]ation|sales report|order counts|invoiced per user|audited per user|created per user|revenue|division wise invoice|checkcall count|total hours|count of pods indexed|contract created per user|shippers or consignees created|open board orders created', group: 'performance' },
		{ pattern: 'out of yard|expensive loads|idle truck|idle in yard|trailer idle|trailers idle|trailer pool|racks dropped|loaded and dropped|temporary trailer', group: 'security' },
		{ pattern: 'bond|crossing|nuevo laredo|south bound|north bound|mexico load imbalance|laredo yard', group: 'border' },
		{ pattern: 'pod |pod$|paps|pars|documents count', group: 'documents' },
		{ pattern: 'invoice|audited|bill to|t-check|quote rate|payroll|pay miles|tonu|detention report|fuel invoice', group: 'billing' },
		{ pattern: 'mir|mechanic|inspection|tire|maintenance|oos unit|pending task', group: 'maintenance' },
		{ pattern: 'mismatch|hos|fuel card|bvd|fuel stop|fuel filled|def consumption', group: 'compliance' },
		{ pattern: 'late loads|waiting time|not planned|not started|uline|after hours|detention', group: 'service' },
		{ pattern: 'dispatch|driver|truck|carrier|contract|probill|zone|order|trip', group: 'dispatch' },
	],
	kpiPattern: '',
	exceptionPattern: '\\bnot\\b|without|late|alert|mismatch|pending|idle|out of yard|error|stopped|discrepen|missed',
	identifyingColumns: ['^t-?chek\\s*id', '^order\\s*no', '^probill\\s*no', '^probill', '^unit\\s*no', '^truck\\s*(no|#)?$', '^trailer\\s*(no|#)?$', '^trip\\s*(id|no)', '^contract\\s*(id|no)', '^driver', '^customer$'],
	dimensions: {
		truck: ['Truck No', 'Truck', 'Truck #', 'Unit No', 'Truck Number', 'BVD Truck Number'],
		trailer: ['Trailer No', 'Trailer #', 'Trailer'],
		driver: ['Driver', 'Driver1 Name', 'Driver Name', 'Driver 1 Name', 'Name'],
		customer: ['Customer', 'Customer Name', 'Bill To'],
		location: ['Location', 'Yard', 'Truck Location', 'Current Location', 'Last Location', 'Fleet Location', 'Terminal'],
		person: ['Dispatcher', 'Arranged By', 'Created By', 'Entered By'],
	},
	ignoreKeys: '^(count|total|grand total|sub ?total)\\b',
	placeholderValues: '^(dummy|fake|test)\\b|^fakefake$|^temp-miss',
};

let cache: { at: number; value: RulesConfig } | null = null;

export async function getRules(fresh = false): Promise<RulesConfig> {
	if (!fresh && cache && Date.now() - cache.at < 15_000) return cache.value;
	const row = (await q<{ value: any }>("select value from settings where key='rules'"))[0];
	const v = { ...DEFAULT_RULES, ...(row?.value || {}) };
	v.dimensions = { ...DEFAULT_RULES.dimensions, ...(row?.value?.dimensions || {}) };
	cache = { at: Date.now(), value: v };
	return v;
}
export const resetRules = () => { cache = null; };

/** Checks every pattern compiles; returns the cleaned rules or throws with the bad pattern named. */
export function validateRules(r: RulesConfig): RulesConfig {
	const re = (p: string, where: string) => { try { if (p) new RegExp(p, 'i'); } catch (e: any) { throw new Error(`${where}: "${p}" is not a valid pattern (${e.message})`); } };
	r.groupRules.forEach((g, i) => re(g.pattern, `Group rule ${i + 1}`));
	re(r.kpiPattern, 'Figures-report pattern');
	re(r.exceptionPattern, 'Exception pattern');
	r.identifyingColumns.forEach((p, i) => re(p, `Identifying column ${i + 1}`));
	re(r.ignoreKeys, 'Values that are not items');
	re(r.placeholderValues, 'Placeholder values');
	const clean = (xs: string[]) => [...new Set((xs || []).map((x) => String(x).trim()).filter(Boolean))];
	return {
		systemMarkers: clean(r.systemMarkers),
		groupRules: r.groupRules.filter((g) => g.pattern.trim()).map((g) => ({ pattern: g.pattern.trim(), group: g.group })),
		kpiPattern: r.kpiPattern.trim(),
		exceptionPattern: r.exceptionPattern.trim(),
		identifyingColumns: clean(r.identifyingColumns),
		dimensions: Object.fromEntries(Object.keys(DEFAULT_RULES.dimensions).map((k) => [k, clean((r.dimensions as any)?.[k] || [])])) as any,
		ignoreKeys: r.ignoreKeys.trim(),
		placeholderValues: (r.placeholderValues || '').trim(),
	};
}

export async function saveRules(r: RulesConfig, by: string) {
	const v = validateRules(r);
	await q(`insert into settings (key, value, updated_at, updated_by) values ('rules',$1,now(),$2)
		on conflict (key) do update set value=excluded.value, updated_at=now(), updated_by=excluded.updated_by`, [v, by]);
	cache = null;
	return v;
}

// ── Helpers used while reading a report email ───────────────────────────────

export function isSystemBody(text: string, r: RulesConfig) {
	const tail = text.slice(-800).toLowerCase();
	return r.systemMarkers.some((m) => tail.includes(m.toLowerCase()));
}

export function groupFor(name: string, r: RulesConfig): string {
	for (const g of r.groupRules) if (new RegExp(g.pattern, 'i').test(name)) return g.group;
	return 'other';
}

export function kindFor(name: string, responseRequired: boolean, r: RulesConfig): 'exception' | 'kpi' | 'notice' {
	if (groupFor(name, r) === 'performance' || (r.kpiPattern && new RegExp(r.kpiPattern, 'i').test(name))) return 'kpi';
	if (responseRequired || (r.exceptionPattern && new RegExp(r.exceptionPattern, 'i').test(name))) return 'exception';
	return 'notice';
}

export function identifyingColumnFor(columns: string[], r: RulesConfig): string | null {
	for (const p of r.identifyingColumns) {
		const re = new RegExp(p, 'i');
		const c = columns.find((x) => re.test(x.trim()));
		if (c) return c;
	}
	return null;
}

export function isIgnoredKey(v: string, r: RulesConfig) {
	return !!r.ignoreKeys && new RegExp(r.ignoreKeys, 'i').test(v);
}

/** Truck, trailer, driver, customer, location and dispatcher of one report line, from its cells. */
export function dimensionsOf(cells: Record<string, string>, r: RulesConfig): Record<keyof DimensionColumns, string | null> {
	const lower = new Map(Object.entries(cells).map(([k, v]) => [k.trim().toLowerCase(), v]));
	const placeholder = r.placeholderValues ? new RegExp(r.placeholderValues, 'i') : null;
	const pick = (names: string[]) => {
		for (const n of names) {
			const v = (lower.get(n.toLowerCase()) || '').trim();
			if (v && v !== '-' && !/^(n\/a|na|none|null|undefined|0)$/i.test(v)) return v.slice(0, 120);
		}
		return null;
	};
	const out: any = {};
	for (const k of Object.keys(r.dimensions) as (keyof DimensionColumns)[]) out[k] = pick(r.dimensions[k]);
	if (out.driver) out.driver = out.driver.replace(/^\d+\s*-\s*/, '').trim() || out.driver;
	if (placeholder) for (const k of Object.keys(out)) if (out[k] && (placeholder.test(out[k]) || placeholder.test(out[k].replace(/^.*?-\s*/, '')))) out[k] = null;
	return out;
}

/** After the dimension columns change: recompute them on every stored report line. */
export async function reapplyDimensions(family?: string) {
	const r = await getRules(true);
	const expr = (names: string[]) => {
		if (!names.length) return 'null';
		const parts = names.map((n) => `nullif(regexp_replace(trim(cells->>'${n.replace(/'/g, "''")}'), '^(n/a|na|none|null|undefined|0|-)$', '', 'i'), '')`);
		const v = `left(coalesce(${parts.join(', ')}), 120)`;
		// PostgreSQL writes a word boundary as \y, not \b
		const pat = r.placeholderValues.replace(/\\b/g, '\\y').replace(/'/g, "''");
		return r.placeholderValues ? `(case when ${v} ~* '${pat}' or regexp_replace(${v}, '^.*?-\\s*', '') ~* '${pat}' then null else ${v} end)` : v;
	};
	const res = await getPool().query(`update report_rows r set truck=${expr(r.dimensions.truck)}, trailer=${expr(r.dimensions.trailer)},
		driver=regexp_replace(${expr(r.dimensions.driver)}, '^\\d+\\s*-\\s*', ''), customer=${expr(r.dimensions.customer)}, location=${expr(r.dimensions.location)},
		person=coalesce((select m.person from messages m where m.id=r.message_id), ${expr(r.dimensions.person)}, r.person)
		${family ? 'where r.family_key=$1' : ''}`, family ? [family] : []);
	return res.rowCount || 0;
}

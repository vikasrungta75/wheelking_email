/**
 * The groups that report families and conversations are sorted into, and the rules that place a new report
 * family in a group from its name. Editable in Knowledge & Skills → Report catalogue (per family).
 */
export const CATEGORIES: { key: string; label: string; description: string }[] = [
	{ key: 'service', label: 'Customer service & on-time', description: 'Late pickups and deliveries, waiting time and detention at customers, loads not planned, trips not started, on-time performance' },
	{ key: 'security', label: 'Yard security & assets', description: 'Trucks or out-of-service units leaving a yard without a trip, high-value loads in yards, idle trucks and trailers, trailer pools' },
	{ key: 'dispatch', label: 'Dispatch & planning', description: 'Trucks dispatched without drivers, drivers and trucks available, carrier contracts, orders and probills without category, contracts not closed' },
	{ key: 'documents', label: 'PODs & documents', description: 'Proof of delivery not uploaded, PAPS/PARS customs documents, documents uploaded by drivers' },
	{ key: 'billing', label: 'Billing, audit & payroll', description: 'Orders audited but not invoiced, T-Check invoices, Bill To missing, quote vs actual rate, payroll and pay miles' },
	{ key: 'maintenance', label: 'Maintenance & safety', description: 'MIR work orders and pending tasks, pre/post trip inspections, mechanics, tyres, maintenance cost, out-of-service units' },
	{ key: 'compliance', label: 'Data quality & compliance', description: 'Mismatches between the TMS, Samsara, fleet compliance and BVD fuel cards, HOS, fuel card activation' },
	{ key: 'border', label: 'Border & cross-border', description: 'Bonded shipments, south/north bound arrivals, Nuevo Laredo, outside carrier crossings, Mexico load balance' },
	{ key: 'performance', label: 'Performance reports', description: 'Daily, weekly and monthly KPI reports: on-time performance, utilisation, miles, sales, invoices, customer order counts' },
	{ key: 'system', label: 'System health', description: 'Report robots that stopped or sent an error email' },
	{ key: 'other', label: 'Other', description: 'Anything else' },
];

const RULES: [RegExp, string][] = [
	[/error email|bot stopped/i, 'system'],
	[/^(weekly|monthly|quarterly|semi annual|daily)\b|on time performance|utili[sz]ation|sales report|order counts|invoiced per user|audited per user|created per user|revenue|division wise invoice|checkcall count|total hours|count of pods indexed|contract created per user|shippers or consignees created|open board orders created/i, 'performance'],
	[/out of yard|expensive loads|idle truck|idle in yard|trailer idle|trailers idle|trailer pool|racks dropped|loaded and dropped|temporary trailer/i, 'security'],
	[/bond|crossing|nuevo laredo|south bound|north bound|mexico load imbalance|laredo yard/i, 'border'],
	[/pod |pod$|paps|pars|documents count/i, 'documents'],
	[/invoice|audited|bill to|t-check|quote rate|payroll|pay miles|tonu|detention report|fuel invoice/i, 'billing'],
	[/mir|mechanic|inspection|tire|maintenance|oos unit|pending task/i, 'maintenance'],
	[/mismatch|hos|fuel card|bvd|fuel stop|fuel filled|def consumption/i, 'compliance'],
	[/late loads|waiting time|not planned|not started|uline|after hours|detention/i, 'service'],
	[/dispatch|driver|truck|carrier|contract|probill|zone|order|trip/i, 'dispatch'],
];

export function categoryFor(name: string): string {
	for (const [re, cat] of RULES) if (re.test(name)) return cat;
	return 'other';
}

/** Exceptions need someone to act; KPI reports are for reading; notices just inform. */
export function kindFor(name: string, responseRequired: boolean): 'exception' | 'kpi' | 'notice' {
	if (categoryFor(name) === 'performance') return 'kpi';
	if (responseRequired || /\bnot\b|without|late|alert|mismatch|pending|idle|out of yard|error|stopped|discrepen|missed/i.test(name)) return 'exception';
	return 'notice';
}

/** The column that identifies the thing an exception is about, in order of preference. */
const ENTITY_PREFS = [/^t-?chek\s*id/i, /^order\s*no/i, /^probill\s*no/i, /^probill/i, /^t-?chek\s*id/i, /^unit\s*no/i, /^truck\s*(no|#)?$/i, /^trailer\s*(no|#)?$/i, /^trip\s*id/i, /^driver/i, /^customer$/i];
export function entityColumnFor(columns: string[]): string | null {
	for (const re of ENTITY_PREFS) {
		const c = columns.find((x) => re.test(x.trim()));
		if (c) return c;
	}
	return null;
}

/** A readable name from a family key: dates and counts taken out ("POD not Uploaded Report - {person}"). */
export function prettyName(key: string): string {
	return key
		.replace(/\s*(?:\b(?:on|as of|as on|for the day|for the|from|between|to|and|in|of)\b|-)?\s*:?\s*<(d|month)>/gi, '')
		.replace(/\s*(from|to|between|and)\s*:?\s*$/i, '')
		.replace(/\s*[-:.]\s*$/g, '')
		.replace(/#/g, 'N')
		.replace(/<(\w+)>/g, '{$1}')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

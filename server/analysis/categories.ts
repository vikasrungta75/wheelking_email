/**
 * The groups that report families and conversations are sorted into, and the rules that place a new report
 * family in a group from its name. Editable in Knowledge & Skills → Report catalogue (per family).
 */
import { DEFAULT_RULES, groupFor, kindFor as kindForRules, identifyingColumnFor } from '../rules';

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

/** Default rules (the editable ones are in server/rules.ts, Rules page). Kept for the catalogue build script. */
export const categoryFor = (name: string) => groupFor(name, DEFAULT_RULES);
export const kindFor = (name: string, responseRequired: boolean) => kindForRules(name, responseRequired, DEFAULT_RULES);
export const entityColumnFor = (columns: string[]) => identifyingColumnFor(columns, DEFAULT_RULES);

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

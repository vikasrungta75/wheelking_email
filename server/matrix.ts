/**
 * Performance Matrix (§3.3): the only place with trends. Monthly buckets, at most 12 months, built from all
 * verified issues and working-well records (current and historical), within the user's departments.
 * Entities come from the masters, so name variants count as one.
 *
 * clean_rate = (working-well records + resolved issues) / (issues + working-well records)
 * direction  = average of the most recent full months vs the earlier months in the range (the current,
 *              unfinished month is left out of the comparison so a partial month does not look like an improvement)
 * lenses     = repeat: at or above the repeat threshold; working: improving, quiet for the last two months, or
 *              clean rate of 90% or more; gaps: worsening, or Critical issues in 2 of the last 3 months
 */
import { q } from './db';
import { getSettings } from './settings';
import type { User } from './auth';
import { scope } from './rbac';

export type Tab = 'offenders' | 'customers' | 'vehicles' | 'categories';
export type Lens = 'repeat' | 'working' | 'gaps';

export function monthRange(from?: string | null, to?: string | null, today = new Date()): string[] {
	const last = to && /^\d{4}-\d\d$/.test(to) ? to : today.toISOString().slice(0, 7);
	let first = from && /^\d{4}-\d\d$/.test(from) ? from : shiftMonth(last, -11);
	if (first < shiftMonth(last, -11)) first = shiftMonth(last, -11); // never more than 12 months
	if (first > last) first = last;
	const out: string[] = [];
	for (let m = first; m <= last; m = shiftMonth(m, 1)) out.push(m);
	return out;
}
export function shiftMonth(m: string, n: number): string {
	const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1));
	return d.toISOString().slice(0, 7);
}
const monthEnd = (m: string) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);

const ENTITY: Record<Tab, { issue: string; join: string; label: string; working?: string; workingJoin?: string }> = {
	offenders: { issue: 'i.party_id', join: 'join parties e on e.id = i.party_id', label: "e.name || ' (' || e.type || ')'" },
	customers: { issue: 'i.customer_id', join: 'join customers e on e.id = i.customer_id', label: 'e.name', working: 'w.customer_id', workingJoin: 'join customers e on e.id = w.customer_id' },
	vehicles: { issue: "(v->>'vehicle_id')::int", join: "cross join lateral jsonb_array_elements(i.vehicles) v join vehicles e on e.id = (v->>'vehicle_id')::int", label: 'e.registration', working: "(v->>'vehicle_id')::int", workingJoin: "cross join lateral jsonb_array_elements(w.vehicles) v join vehicles e on e.id = (v->>'vehicle_id')::int" },
	categories: { issue: 'i.category_id', join: 'join categories e on e.id = i.category_id', label: 'e.name' },
};

export function direction(series: number[], recentMonths: number, improving: number, worsening: number): { arrow: 'up' | 'down' | 'flat'; status: 'Improving' | 'Stable' | 'Worsening'; recent: number; earlier: number } {
	const k = Math.max(1, Math.min(recentMonths, Math.floor(series.length / 2) || 1));
	const recentArr = series.slice(-k);
	const earlierArr = series.slice(0, -k);
	const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
	const recent = avg(recentArr);
	const earlier = avg(earlierArr);
	if (!earlierArr.length) return { arrow: 'flat', status: 'Stable', recent, earlier };
	if (earlier === 0 && recent === 0) return { arrow: 'flat', status: 'Stable', recent, earlier };
	if (earlier === 0) return { arrow: 'up', status: 'Worsening', recent, earlier };
	if (recent <= earlier * improving) return { arrow: 'down', status: 'Improving', recent, earlier };
	if (recent >= earlier * worsening && recent - earlier >= 0.5) return { arrow: 'up', status: 'Worsening', recent, earlier };
	return { arrow: 'flat', status: 'Stable', recent, earlier };
}

export async function matrix(user: User, tab: Tab, lens: Lens, fromM?: string | null, toM?: string | null) {
	const s = (await getSettings()).matrix;
	const months = monthRange(fromM, toM);
	const start = `${months[0]}-01`;
	const end = monthEnd(months[months.length - 1]);
	const e = ENTITY[tab];
	const params: unknown[] = [start, end];
	const sc = scope(user, 'i.department_id', params);
	const rows = await q<any>(`select ${e.issue} eid, ${e.label} label, to_char(i.email_day, 'YYYY-MM') as month, i.email_day::text as day, i.criticality, i.status,
			c.name category, coalesce(cu.name, i.customer_raw) customer
		from issues i ${e.join} left join categories c on c.id=i.category_id left join customers cu on cu.id=i.customer_id
		where i.email_day between $1::date and $2::date and i.verification='verified' and not i.false_positive and i.merged_into is null and ${sc}`, params);
	const wrows = e.working ? await (async () => {
		const p2: unknown[] = [start, end];
		const sc2 = scope(user, 'w.department_id', p2);
		return q<any>(`select ${e.working} eid, ${e.label} label, to_char(w.email_day, 'YYYY-MM') as month from working_signals w ${e.workingJoin}
			where w.email_day between $1::date and $2::date and w.verification='verified' and ${sc2}`, p2);
	})() : [];
	const ents = new Map<number, any>();
	const get = (id: number, label: string) => {
		let x = ents.get(id);
		if (!x) ents.set(id, (x = { id, label, total: 0, critHigh: 0, critical: 0, open: 0, resolved: 0, lastSeen: null as string | null, cats: new Map<string, number>(), custs: new Map<string, number>(), monthly: Object.fromEntries(months.map((m) => [m, 0])), positives: 0, critMonths: new Set<string>() }));
		return x;
	};
	for (const r of rows) {
		const x = get(r.eid, r.label);
		x.total++;
		if (r.criticality === 'Critical' || r.criticality === 'High') x.critHigh++;
		if (r.criticality === 'Critical') { x.critical++; x.critMonths.add(r.month); }
		if (['open', 'acknowledged', 'in_progress'].includes(r.status)) x.open++;
		if (r.status === 'resolved') x.resolved++;
		if (!x.lastSeen || r.day > x.lastSeen) x.lastSeen = r.day;
		if (r.category) x.cats.set(r.category, (x.cats.get(r.category) || 0) + 1);
		if (r.customer) x.custs.set(r.customer, (x.custs.get(r.customer) || 0) + 1);
		if (r.month in x.monthly) x.monthly[r.month]++;
	}
	for (const w of wrows) get(w.eid, w.label).positives++;
	const threshold = tab === 'offenders' ? s.offenderThreshold : tab === 'customers' ? s.customerThreshold : tab === 'vehicles' ? s.vehicleThreshold : 0;
	const top = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
	const currentMonth = new Date().toISOString().slice(0, 7);
	const partial = months[months.length - 1] === currentMonth && months.length > 2;
	const last3 = months.slice(partial ? -4 : -3).slice(0, 3);
	let list = [...ents.values()].map((x) => {
		const series = months.map((m) => x.monthly[m]);
		const d = direction(partial ? series.slice(0, -1) : series, s.recentMonths, s.improvingRatio, s.worseningRatio);
		const lastTwo = series.slice(-2).reduce((a, b) => a + b, 0);
		const clean = x.total + x.positives ? (x.positives + x.resolved) / (x.total + x.positives) : null;
		return {
			id: x.id, label: x.label, total: x.total, critHigh: x.critHigh, critical: x.critical, open: x.open, lastSeen: x.lastSeen,
			top: tab === 'categories' ? top(x.custs) : top(x.cats), cleanRate: clean == null ? null : Math.round(clean * 100) / 100, positives: x.positives,
			series, direction: d.arrow, status: d.status, criticalMonths: x.critMonths.size, recentCriticalMonths: last3.filter((m) => x.critMonths.has(m)).length,
			quietRecently: x.total > 0 && lastTwo === 0,
		};
	});
	list = list.filter((x) => {
		if (lens === 'repeat') return tab === 'categories' ? x.total > 0 : x.total >= threshold;
		if (lens === 'working') return x.status === 'Improving' || x.quietRecently || (x.cleanRate != null && x.cleanRate >= 0.9) || (x.total === 0 && x.positives > 0);
		return x.status === 'Worsening' || x.recentCriticalMonths >= 2;
	});
	list.sort((a, b) => (lens === 'working' ? (b.cleanRate ?? 0) - (a.cleanRate ?? 0) || a.total - b.total : b.total - a.total || b.critHigh - a.critHigh));
	return { tab, lens, months, threshold, partialMonth: partial ? currentMonth : null, rows: list };
}

/** One entity: monthly counts over the range and its issues. */
export async function matrixEntity(user: User, tab: Tab, id: number, fromM?: string | null, toM?: string | null) {
	const months = monthRange(fromM, toM);
	const params: unknown[] = [`${months[0]}-01`, monthEnd(months[months.length - 1]), id];
	const sc = scope(user, 'i.department_id', params);
	const cond = tab === 'offenders' ? 'i.party_id = $3' : tab === 'customers' ? 'i.customer_id = $3' : tab === 'categories' ? 'i.category_id = $3' : `i.vehicles @> jsonb_build_array(jsonb_build_object('vehicle_id', $3::int))`;
	const issues = await q<any>(`select i.id, i.title, i.criticality, i.status, i.email_day::text, d.name department, c.name category, coalesce(cu.name, i.customer_raw) customer
		from issues i left join departments d on d.id=i.department_id left join categories c on c.id=i.category_id left join customers cu on cu.id=i.customer_id
		where i.email_day between $1::date and $2::date and i.verification='verified' and not i.false_positive and i.merged_into is null and ${cond} and ${sc}
		order by i.email_day desc limit 500`, params);
	const monthly = months.map((m) => ({ month: m, issues: issues.filter((i) => i.email_day.startsWith(m)).length, critHigh: issues.filter((i) => i.email_day.startsWith(m) && ['Critical', 'High'].includes(i.criticality)).length }));
	return { months, monthly, issues };
}

/**
 * Entity masters: customers, vehicles and responsible parties. The model's raw names are resolved here; only an
 * approved master record counts as verified. Anything not found is proposed for admin approval (never trusted
 * until approved) and shown as "unverified".
 */
import { q, one } from '../db';
import { normaliseVehicle, findVehicles } from '../vehicles';
import { getSettings } from '../settings';

const SUFFIX = /\b(pvt|private|ltd|limited|llp|inc|incorporated|co|company|corp|corporation|the|plc|llc|gmbh|india)\b/g;
export function normName(s: string | null | undefined): string {
	return (s || '').toLowerCase().replace(/[.,&'()\-\/]/g, ' ').replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim();
}

interface Master { id: number; name: string; keys: string[]; domains: string[]; type?: string; emails?: string[]; key_account?: boolean }
let cache: { at: number; customers: Master[]; vehicles: Master[]; parties: Master[] } | null = null;
export const resetMasters = () => { cache = null; };

async function masters() {
	if (cache && Date.now() - cache.at < 30_000) return cache;
	const customers = (await q<any>("select id, name, aliases, email_domains, key_account from customers where status='approved' and merged_into is null")).map((c) => ({
		id: c.id, name: c.name, keys: [c.name, ...c.aliases].map(normName).filter(Boolean), domains: c.email_domains.map((d: string) => d.toLowerCase()), key_account: c.key_account,
	}));
	const vehicles = (await q<any>("select id, registration, aliases from vehicles where status='approved' and merged_into is null")).map((v) => ({
		id: v.id, name: v.registration, keys: [v.registration, ...v.aliases].map(normaliseVehicle), domains: [],
	}));
	const parties = (await q<any>("select id, name, type, aliases, emails from parties where status='approved' and merged_into is null")).map((p) => ({
		id: p.id, name: p.name, type: p.type, keys: [p.name, ...p.aliases].map(normName).filter(Boolean), domains: [], emails: p.emails.map((e: string) => e.toLowerCase()),
	}));
	cache = { at: Date.now(), customers, vehicles, parties };
	return cache;
}

export interface Resolved { id: number | null; name: string | null; raw: string | null; verified: boolean; keyAccount?: boolean }

export async function resolveCustomer(raw: string | null, senderEmail?: string): Promise<Resolved> {
	const m = await masters();
	const n = normName(raw);
	let hit = n ? m.customers.find((c) => c.keys.includes(n)) : undefined;
	if (!hit && n) hit = m.customers.find((c) => c.keys.some((k) => k.length >= 5 && (n.startsWith(`${k} `) || k.startsWith(`${n} `))));
	if (!hit && !raw && senderEmail) {
		const dom = senderEmail.split('@')[1]?.toLowerCase();
		if (dom) hit = m.customers.find((c) => c.domains.includes(dom));
	}
	if (hit) return { id: hit.id, name: hit.name, raw, verified: true, keyAccount: hit.key_account };
	const id = raw ? await propose('customer', raw) : null;
	if (id) return { id, name: raw!.trim(), raw, verified: true, keyAccount: false };
	return { id: null, name: null, raw, verified: false };
}

export async function resolveVehicle(raw: string): Promise<Resolved> {
	const m = await masters();
	const n = normaliseVehicle(raw);
	const hit = m.vehicles.find((v) => v.keys.includes(n));
	if (hit) return { id: hit.id, name: hit.name, raw: n, verified: true };
	const id = n ? await propose('vehicle', n) : null;
	if (id) return { id, name: n, raw: n, verified: true };
	return { id: null, name: null, raw: n, verified: false };
}

export async function resolveParty(raw: string | null, type: string, emailsInThread: string[] = []): Promise<Resolved & { type: string }> {
	const m = await masters();
	const n = normName(raw);
	let hit = n ? m.parties.find((p) => p.keys.includes(n)) : undefined;
	if (!hit && n) hit = m.parties.find((p) => p.keys.some((k) => k.split(' ')[0] === n && n.length >= 4 && m.parties.filter((x) => x.keys.some((y) => y.split(' ')[0] === n)).length === 1));
	if (!hit && type === 'department' && n) hit = undefined;
	if (hit) return { id: hit.id, name: hit.name, raw, verified: true, type: hit.type || type };
	const id = raw && type !== 'unknown' ? await propose('party', raw, type) : null;
	void emailsInThread;
	if (id) return { id, name: raw!.trim(), raw, verified: true, type };
	return { id: null, name: null, raw, verified: false, type };
}

/**
 * New entity seen in email. With Settings → Grounding → "add names from email automatically" on (the default) it
 * goes straight into the masters as approved and its id is returned; otherwise it is added as "proposed" for an
 * admin to approve or merge, and null is returned. A name an admin rejected stays rejected either way.
 */
async function propose(kind: 'customer' | 'vehicle' | 'party', raw: string, type?: string): Promise<number | null> {
	const auto = (await getSettings()).grounding.autoApproveFromEmail;
	const status = auto ? 'approved' : 'proposed';
	let row: { id: number; status: string; merged_into: number | null } | undefined;
	if (kind === 'vehicle') {
		row = (await q<any>(`insert into vehicles (registration, status, source, seen_count) values ($1,$2,'email',1)
			on conflict (registration) do update set seen_count = vehicles.seen_count + 1 returning id, status, merged_into`, [raw, status]))[0];
	} else {
		const table = kind === 'customer' ? 'customers' : 'parties';
		const n = normName(raw);
		if (!n) return null;
		const rows = await q<any>(`select id, name, aliases, status, merged_into from ${table}`);
		row = rows.find((r) => [r.name, ...r.aliases].some((x: string) => normName(x) === n));
		if (row) await q(`update ${table} set seen_count = seen_count + 1 where id=$1`, [row.id]);
		else if (kind === 'customer') row = (await q<any>("insert into customers (name, status, source, seen_count) values ($1,$2,'email',1) returning id, status, merged_into", [raw.trim().slice(0, 200), status]))[0];
		else row = (await q<any>("insert into parties (name, type, status, source, seen_count) values ($1,$2,$3,'email',1) returning id, status, merged_into", [raw.trim().slice(0, 200), ['employee', 'driver', 'vendor', 'department'].includes(type || '') ? type : 'employee', status]))[0];
	}
	if (!row) return null;
	if (row.merged_into) return row.merged_into;
	if (row.status === 'approved') { resetMasters(); return row.id; }
	return null;
}

/** Customers, parties and vehicles likely relevant to an email, for the model's context. */
export async function relevantEntities(text: string, senderEmail: string) {
	const m = await masters();
	const t = ` ${normName(text)} `;
	const dom = senderEmail.split('@')[1]?.toLowerCase();
	const customers = m.customers.filter((c) => c.keys.some((k) => k && t.includes(` ${k} `)) || (dom && c.domains.includes(dom))).slice(0, 15);
	const parties = m.parties.filter((p) => p.keys.some((k) => k && t.includes(` ${k} `)) || (p.emails || []).includes(senderEmail.toLowerCase())).slice(0, 15);
	const found = new Set(findVehicles(text, ['.*']));
	const vehicles = m.vehicles.filter((v) => v.keys.some((k) => k && found.has(k))).slice(0, 15);
	return {
		customers: customers.map((c) => ({ name: c.name, aliases: c.keys, key_account: !!c.key_account })),
		parties: parties.map((p) => ({ name: p.name, type: p.type })),
		vehicles: vehicles.map((v) => v.name),
	};
}

export async function isKeyAccount(customerId: number | null) {
	if (!customerId) return false;
	return !!(await one<{ key_account: boolean }>('select key_account from customers where id=$1', [customerId]))?.key_account;
}

/** Version history for every knowledge-base object. */
export async function saveVersion(objectType: string, objectId: number, data: unknown, by: string | null, note = '') {
	const v = await one<{ v: number }>('select coalesce(max(version),0)+1 v from kb_versions where object_type=$1 and object_id=$2', [objectType, objectId]);
	await q('insert into kb_versions (object_type, object_id, version, data, note, changed_by) values ($1,$2,$3,$4,$5,$6)', [objectType, objectId, v!.v, JSON.stringify(data), note, by]);
}

/**
 * Deterministic rules applied after the model (§2.4, §2.5): escalation and department routing.
 * Rules win over the model; every escalation is written to the issue's audit trail with the rule that caused it.
 */
import { now } from '../time';
import { q, one } from '../db';
import { getSettings, LEVELS, type Level } from '../settings';
import { deptByName, categories, UNASSIGNED } from '../kb/taxonomy';

export const raise = (l: Level): Level => LEVELS[Math.max(0, LEVELS.indexOf(l) - 1)];
export const higher = (a: Level, b: Level): Level => (LEVELS.indexOf(a) <= LEVELS.indexOf(b) ? a : b);

export interface EscalationInput { issueId?: number | null; customerId: number | null; keyAccount: boolean; vehicleIds: number[]; partyId: number | null; followupCount: number; status?: string }
export interface Escalation { rule: 'key_account' | 'repeat_customer' | 'repeat_vehicle' | 'repeat_party' | 'followup'; detail: string }

/** Which escalation rules apply (raising is one level, however many rules match). */
export async function escalationRules(x: EscalationInput): Promise<Escalation[]> {
	const s = (await getSettings()).criticality;
	const out: Escalation[] = [];
	if (s.keyAccountRule && x.keyAccount) out.push({ rule: 'key_account', detail: 'Customer is on the Key Accounts list' });
	if (s.repeatRule) {
		const open = `status in ('open','acknowledged','in_progress') and not false_positive and merged_into is null and verification='verified' and ($1::bigint is null or id <> $1) and last_activity_at > '${new Date(now().getTime() - Math.max(1, s.repeatLookbackDays || 30) * 86400_000).toISOString()}'::timestamptz`;
		const n = s.repeatOpenThreshold;
		if (x.customerId) {
			const c = (await one<{ n: number }>(`select count(*)::int n from issues where ${open} and customer_id=$2`, [x.issueId || null, x.customerId]))!.n;
			if (c >= n) out.push({ rule: 'repeat_customer', detail: `Customer already has ${c} open issue(s) (threshold ${n})` });
		}
		for (const v of x.vehicleIds) {
			const c = (await one<{ n: number }>(`select count(*)::int n from issues where ${open} and vehicles @> $2::jsonb`, [x.issueId || null, JSON.stringify([{ vehicle_id: v }])]))!.n;
			if (c >= n) { out.push({ rule: 'repeat_vehicle', detail: `Vehicle already has ${c} open issue(s) (threshold ${n})` }); break; }
		}
		if (x.partyId) {
			const c = (await one<{ n: number }>(`select count(*)::int n from issues where ${open} and party_id=$2`, [x.issueId || null, x.partyId]))!.n;
			if (c >= n) out.push({ rule: 'repeat_party', detail: `Responsible party already has ${c} open issue(s) (threshold ${n})` });
		}
	}
	// followup_count counts emails after the first, so the 3rd email on the thread has followup_count 2
	if (s.followupRule && x.followupCount + 1 >= s.followupThreshold && !['resolved', 'dismissed'].includes(x.status || 'open')) {
		out.push({ rule: 'followup', detail: `Email ${x.followupCount + 1} on this issue without a resolution` });
	}
	return out;
}

export function applyEscalation(base: Level, rules: Escalation[]): Level {
	return rules.length ? raise(base) : base;
}

/** Department: the first matching routing rule wins; else the model's department; else Unassigned (null). */
export async function routeDepartment(o: { llmDepartment: string | null; mailboxId: number; senderEmail: string; subject: string; body: string; categoryId: number | null }): Promise<{ departmentId: number | null; source: string }> {
	const rules = await q<any>('select r.*, m.address from routing_rules r left join mailboxes m on r.kind=\'mailbox\' and m.address=lower(r.pattern) where r.active order by r.priority, r.id');
	const dom = o.senderEmail.split('@')[1]?.toLowerCase() || '';
	const text = `${o.subject}\n${o.body}`.toLowerCase();
	const mbx = await one<{ address: string; default_department_id: number | null }>('select address, default_department_id from mailboxes where id=$1', [o.mailboxId]);
	for (const r of rules) {
		const p = String(r.pattern).toLowerCase().trim();
		if (r.kind === 'keyword' && p && text.includes(p)) return { departmentId: r.department_id, source: `rule: keyword "${r.pattern}"` };
		if (r.kind === 'sender_domain' && p && (dom === p.replace(/^@/, '') || dom.endsWith(`.${p.replace(/^@/, '')}`))) return { departmentId: r.department_id, source: `rule: sender domain ${r.pattern}` };
		if (r.kind === 'mailbox' && mbx && p === mbx.address) return { departmentId: r.department_id, source: `rule: mailbox ${r.pattern}` };
		if (r.kind === 'category' && o.categoryId) {
			const cat = (await categories()).find((c) => c.id === o.categoryId);
			if (cat && cat.name.toLowerCase() === p) return { departmentId: r.department_id, source: `rule: category ${r.pattern}` };
		}
	}
	if (mbx?.default_department_id) return { departmentId: mbx.default_department_id, source: 'mailbox default' };
	if (o.categoryId) {
		const cat = (await categories()).find((c) => c.id === o.categoryId);
		if (cat?.default_department_id) return { departmentId: cat.default_department_id, source: 'category default' };
	}
	if (o.llmDepartment && o.llmDepartment !== UNASSIGNED) {
		const d = await deptByName(o.llmDepartment);
		if (d) return { departmentId: d.id, source: 'model' };
	}
	return { departmentId: null, source: 'unassigned' };
}

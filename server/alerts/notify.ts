/**
 * Alerts (§3.4): Critical issues notify the department's recipients and the admin list immediately, by email
 * (SMTP relay: the app never sends from the Microsoft 365 mailboxes, which stay read-only) and/or Microsoft Teams
 * (incoming webhook). One alert per issue, plus one if it is escalated again; no digests. Every alert links
 * straight to the issue. Optional: High issues open with no owner for N hours notify the department head.
 */
import nodemailer from 'nodemailer';
import { q, one } from '../db';
import { getSettings, secret, unseal, type Level } from '../settings';
import { logError } from '../audit';
import { now } from '../time';

type Sender = (msg: { channel: 'email' | 'teams'; to: string[]; subject: string; text: string; url: string }) => Promise<void>;
let testSender: Sender | null = null;
export const setTestSender = (s: Sender | null) => { testSender = s; };

function inQuietHours(start: string, end: string, tz: string): boolean {
	const hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now());
	return start <= end ? hm >= start && hm < end : hm >= start || hm < end;
}

async function send(channel: 'email' | 'teams', to: string[], subject: string, text: string, url: string) {
	if (testSender) return testSender({ channel, to, subject, text, url });
	const s = await getSettings();
	if (channel === 'email') {
		const smtp = s.alerts.smtp;
		if (!smtp.host || !smtp.from) throw new Error('SMTP relay not set up (Admin → Settings → Alerts)');
		const t = nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.secure, auth: smtp.user ? { user: smtp.user, pass: await secret('smtpPass') } : undefined });
		await t.sendMail({ from: smtp.from, to: to.join(', '), subject, text: `${text}\n\nOpen the issue: ${url}` });
		return;
	}
	for (const hook of to) {
		const res = await fetch(hook, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				type: 'message',
				attachments: [{
					contentType: 'application/vnd.microsoft.card.adaptive',
					content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', text: subject, weight: 'Bolder', wrap: true }, { type: 'TextBlock', text, wrap: true }], actions: [{ type: 'Action.OpenUrl', title: 'Open the issue', url }] },
				}],
			}),
		});
		if (!res.ok) throw new Error(`Teams webhook ${res.status}`);
	}
}

/** Sends one alert for an issue, once per dedupe key. Returns the alert status. */
export async function alertIssue(issueId: number, kind: 'critical' | 'reescalation' | 'high_unowned'): Promise<string> {
	const s = await getSettings();
	const i = await one<any>(`select i.*, d.name dept, d.alert_emails, d.teams_webhook_enc, d.head_user_id, c.name cat, coalesce(cu.name, i.customer_raw) cust,
		(select email from users where id=d.head_user_id) head_email from issues i left join departments d on d.id=i.department_id
		left join categories c on c.id=i.category_id left join customers cu on cu.id=i.customer_id where i.id=$1`, [issueId]);
	if (!i || i.verification !== 'verified' || i.backfill) return 'skipped';
	const key = kind === 'reescalation' ? `issue:${issueId}:reescalation` : `issue:${issueId}:${kind}`;
	const exists = await one('select 1 from alerts where dedupe_key=$1', [key]);
	if (exists) return 'duplicate';
	const level = i.criticality as Level;
	const quiet = s.alerts.quietHours.enabled && inQuietHours(s.alerts.quietHours.start, s.alerts.quietHours.end, s.general.timezone) && !(level === 'Critical' && s.alerts.criticalIgnoresQuietHours);
	const enabledLevel = kind === 'high_unowned' || s.alerts.levels.includes(level);
	const url = `${process.env.APP_URL || 'http://localhost:8888'}/?issue=${issueId}`;
	const subject = kind === 'high_unowned' ? `High issue with no owner: ${i.title}` : `${level}${kind === 'reescalation' ? ' (escalated)' : ''}: ${i.title}`;
	const text = [`${i.dept || 'Unassigned'} · ${i.cat || ''}${i.cust ? ` · ${i.cust}` : ''}${(i.vehicles || []).length ? ` · ${i.vehicles.map((v: any) => v.reg).join(', ')}` : ''}`, i.summary, `Action: ${i.action_required}`, `Why: ${i.criticality_reason}`].join('\n');
	const emails = kind === 'high_unowned' ? [i.head_email].filter(Boolean) : [...new Set([...(i.alert_emails || []), ...s.alerts.adminEmails])];
	const hooks = kind === 'high_unowned' ? [] : [unseal(i.teams_webhook_enc), await secret('teamsGlobal')].filter(Boolean);
	const channels: string[] = [];
	let status = 'sent';
	let error: string | null = null;
	if (!enabledLevel || quiet) status = 'skipped';
	else {
		try {
			if (s.alerts.emailEnabled && emails.length) { await send('email', emails, subject, text, url); channels.push('email'); }
			if (s.alerts.teamsEnabled && hooks.length) { await send('teams', hooks, subject, text, url); channels.push('teams'); }
			if (!channels.length) { status = 'skipped'; error = 'No channel enabled or no recipients configured'; }
		} catch (e: any) {
			status = 'failed';
			error = e.message;
			await logError('alert', `Alert for issue ${issueId} failed: ${e.message}`, { kind });
		}
	}
	const ins = await q('insert into alerts (issue_id, kind, dedupe_key, channels, recipients, status, error) values ($1,$2,$3,$4,$5,$6,$7) on conflict (dedupe_key) do nothing returning id',
		[issueId, kind, key, channels, [...emails, ...hooks.map(() => 'teams webhook')], status, error || (quiet ? 'quiet hours' : !enabledLevel ? `${level} alerts are turned off` : null)]);
	return ins.length ? status : 'duplicate';
}

/** High issues open with no owner for longer than the setting: one notice to the department head. */
export async function checkHighUnowned() {
	const s = await getSettings();
	const h = s.alerts.highUnownedHours;
	if (!h) return 0;
	const rows = await q<{ id: number }>(`select id from issues where criticality='High' and status='open' and owner_user_id is null and verification='verified' and not backfill
		and created_at < $1::timestamptz - ($2 || ' hours')::interval and merged_into is null`, [now(), h]);
	let n = 0;
	for (const r of rows) if ((await alertIssue(r.id, 'high_unowned')) === 'sent') n++;
	return n;
}

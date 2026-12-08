/**
 * Microsoft 365 through Microsoft Graph, read-only (application permission Mail.Read, limited to the configured
 * mailboxes by an Exchange application access policy: docs/m365-setup.md). Only GET requests are made.
 *
 * Each run lists messages by receivedDateTime for the analysis window. The ledger makes this idempotent, so
 * re-reading the same window is safe; this is simpler and more robust than delta tokens for a 2-day window.
 */
import { getSettings, secret } from '../settings';
import { htmlToText } from './text';
import { logError } from '../audit';
import type { MailSource, SourceMessage } from './source';

const GRAPH = 'https://graph.microsoft.com/v1.0';
let token: { value: string; exp: number; for: string } | null = null;
export const graphHealth = { lastOkAt: null as string | null, lastError: null as string | null, throttledUntil: null as string | null, tokenExpiresAt: null as string | null, throttleCount: 0 };

async function cfg() {
	const s = await getSettings();
	return { tenantId: s.microsoft.tenantId, clientId: s.microsoft.clientId, clientSecret: await secret('msClientSecret') };
}
export async function graphConfigured() {
	const c = await cfg();
	return !!(c.tenantId && c.clientId && c.clientSecret);
}

async function accessToken(): Promise<string> {
	const c = await cfg();
	if (!c.tenantId || !c.clientId || !c.clientSecret) throw new Error('Microsoft 365 is not set up (Admin → Settings → Microsoft 365)');
	const k = `${c.tenantId}|${c.clientId}`;
	if (token && token.for === k && token.exp > Date.now() + 60_000) return token.value;
	const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenantId)}/oauth2/v2.0/token`, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
	});
	const d: any = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`Microsoft sign-in failed: ${d.error_description || d.error || res.status}`);
	token = { value: d.access_token, exp: Date.now() + d.expires_in * 1000, for: k };
	graphHealth.tokenExpiresAt = new Date(token.exp).toISOString();
	return token.value;
}

async function get(url: string, prefer?: string): Promise<any> {
	for (let attempt = 0; attempt < 6; attempt++) {
		const res = await fetch(url, { headers: { authorization: `Bearer ${await accessToken()}`, accept: 'application/json', ...(prefer ? { Prefer: prefer } : {}) }, signal: AbortSignal.timeout(60_000) });
		if (res.status === 429 || res.status === 503 || res.status === 504) {
			const wait = Number(res.headers.get('retry-after') || 2 ** attempt) * 1000;
			graphHealth.throttleCount++;
			graphHealth.throttledUntil = new Date(Date.now() + wait).toISOString();
			await logError('graph', `Graph throttled (${res.status}), retrying in ${Math.round(wait / 1000)}s`, { url: url.split('?')[0] }, null, 'warn');
			await new Promise((r) => setTimeout(r, Math.min(wait, 60_000)));
			continue;
		}
		const d: any = await res.json().catch(() => ({}));
		if (!res.ok) {
			const e: any = new Error(`Microsoft Graph ${res.status}: ${d?.error?.message || res.statusText}`);
			e.status = res.status;
			graphHealth.lastError = e.message;
			throw e;
		}
		graphHealth.lastOkAt = new Date().toISOString();
		return d;
	}
	throw new Error('Microsoft Graph kept throttling the request');
}

const SELECT = 'id,internetMessageId,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,sentDateTime,body,webLink,isDraft';

function toMsg(m: any, folder: string): SourceMessage | null {
	if (m.isDraft) return null;
	const addr = (r: any) => (r?.emailAddress?.address || '').toLowerCase();
	const html = m.body?.contentType === 'html';
	return {
		graphId: m.id,
		internetMessageId: m.internetMessageId || null,
		conversationId: m.conversationId || null,
		receivedAt: new Date(m.receivedDateTime),
		sentAt: new Date(m.sentDateTime || m.receivedDateTime),
		from: addr(m.from),
		fromName: m.from?.emailAddress?.name || '',
		to: (m.toRecipients || []).map(addr),
		cc: (m.ccRecipients || []).map(addr),
		subject: m.subject || '',
		body: html ? htmlToText(m.body.content || '') : m.body?.content || '',
		webLink: m.webLink || null,
		folder,
	};
}

export const graphSource: MailSource = {
	name: 'graph',
	async list(mailbox, folders, since, until) {
		const out: SourceMessage[] = [];
		for (const folder of folders) {
			const filter = `receivedDateTime ge ${since.toISOString()}${until ? ` and receivedDateTime lt ${until.toISOString()}` : ''}`;
			let url: string | null = `${GRAPH}/users/${encodeURIComponent(mailbox)}/mailFolders/${encodeURIComponent(folder)}/messages?$select=${SELECT}&$filter=${encodeURIComponent(filter)}&$orderby=receivedDateTime asc&$top=50`;
			while (url) {
				const page: any = await get(url, 'outlook.body-content-type="text"');
				for (const m of page.value || []) { const x = toMsg(m, folder); if (x) out.push(x); }
				url = page['@odata.nextLink'] || null;
			}
		}
		return out.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());
	},
	async thread(mailbox, conversationId, before, limit) {
		const filter = `conversationId eq '${conversationId.replace(/'/g, "''")}'`;
		const page = await get(`${GRAPH}/users/${encodeURIComponent(mailbox)}/messages?$select=${SELECT}&$filter=${encodeURIComponent(filter)}&$top=${Math.min(50, limit * 2)}`, 'outlook.body-content-type="text"');
		return (page.value || []).map((m: any) => toMsg(m, 'thread')).filter((m: SourceMessage | null): m is SourceMessage => !!m && m.receivedAt < before)
			.sort((a: SourceMessage, b: SourceMessage) => a.receivedAt.getTime() - b.receivedAt.getTime()).slice(-limit);
	},
};

export async function testMailbox(address: string) {
	try {
		const f = await get(`${GRAPH}/users/${encodeURIComponent(address)}/mailFolders/inbox?$select=totalItemCount`);
		return { ok: true, inbox: f.totalItemCount };
	} catch (e: any) {
		return { ok: false, reason: e.status === 403 ? 'Access denied: add this mailbox to the application access policy and check admin consent for Mail.Read (docs/m365-setup.md).' : e.status === 404 ? 'Mailbox not found in this tenant.' : e.message };
	}
}

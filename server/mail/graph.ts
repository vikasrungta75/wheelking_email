/**
 * Microsoft 365 (Microsoft Graph), read-only.
 *
 * Application permission Mail.Read with administrator consent, limited to the in-scope mailboxes by an Exchange
 * Online application access policy (docs/MICROSOFT_365_SETUP.md). Nothing is ever sent, moved, flagged or deleted
 * in the mailboxes: the only calls are GET requests.
 *
 * Each mailbox folder is read with a delta query, so after the first read only new mail is fetched.
 */
import { getSettings, secret } from '../settings';
import { htmlToText } from './text';
import type { InMessage } from './types';

const GRAPH = 'https://graph.microsoft.com/v1.0';
let token: { value: string; exp: number; for: string } | null = null;

export async function msConfig() {
	const s = await getSettings();
	return { tenantId: s.microsoft.tenantId, clientId: s.microsoft.clientId, clientSecret: await secret('msClientSecret') };
}
export async function microsoftConfigured() {
	const c = await msConfig();
	return !!(c.tenantId && c.clientId && c.clientSecret);
}

async function accessToken(): Promise<string> {
	const c = await msConfig();
	if (!c.tenantId || !c.clientId || !c.clientSecret) throw new Error('Microsoft 365 is not set up: enter the tenant ID, client ID and client secret in Settings → Mailboxes.');
	const forKey = `${c.tenantId}|${c.clientId}`;
	if (token && token.for === forKey && token.exp > Date.now() + 60_000) return token.value;
	const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenantId)}/oauth2/v2.0/token`, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'client_credentials', scope: 'https://graph.microsoft.com/.default' }),
	});
	const data: any = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`Microsoft sign-in failed: ${data.error_description || data.error || res.status}`);
	token = { value: data.access_token, exp: Date.now() + data.expires_in * 1000, for: forKey };
	return token.value;
}

async function graphGet(url: string, headers: Record<string, string> = {}): Promise<any> {
	for (let attempt = 0; attempt < 5; attempt++) {
		const res = await fetch(url, { headers: { authorization: `Bearer ${await accessToken()}`, accept: 'application/json', ...headers } });
		if (res.status === 429 || res.status >= 500) {
			const wait = Number(res.headers.get('retry-after') || 2 ** attempt) * 1000;
			await new Promise((r) => setTimeout(r, Math.min(wait, 30_000)));
			continue;
		}
		const data: any = await res.json().catch(() => ({}));
		if (!res.ok) {
			const e: any = new Error(`Microsoft Graph ${res.status}: ${data?.error?.message || res.statusText}`);
			e.status = res.status;
			e.code = data?.error?.code;
			throw e;
		}
		return data;
	}
	throw new Error('Microsoft Graph kept throttling the request');
}

/** Checks the app can read a mailbox (consent and access policy in place). */
export async function testMailbox(address: string) {
	try {
		const f = await graphGet(`${GRAPH}/users/${encodeURIComponent(address)}/mailFolders/inbox?$select=displayName,totalItemCount`);
		const sent = await graphGet(`${GRAPH}/users/${encodeURIComponent(address)}/mailFolders/sentitems?$select=totalItemCount`).catch(() => null);
		return { ok: true, inbox: f.totalItemCount, sent: sent?.totalItemCount ?? null };
	} catch (e: any) {
		const reason = e.status === 403 || e.code === 'ErrorAccessDenied'
			? 'Access denied: add this mailbox to the application access policy in Exchange Online (docs/MICROSOFT_365_SETUP.md), and check admin consent for Mail.Read.'
			: e.status === 404 ? 'Mailbox not found in this tenant. Check the address.' : e.message;
		return { ok: false, reason };
	}
}

const SELECT = ['id', 'internetMessageId', 'conversationId', 'subject', 'from', 'toRecipients', 'ccRecipients', 'receivedDateTime', 'sentDateTime', 'body', 'hasAttachments', 'isDraft'].join(',');

function toMessage(m: any, folder: string): InMessage | null {
	if (m['@removed'] || m.isDraft) return null;
	const a = (r: any) => ({ address: (r?.emailAddress?.address || '').toLowerCase(), name: r?.emailAddress?.name || '' });
	const html = m.body?.contentType === 'html' ? m.body.content || '' : '';
	return {
		providerId: m.id,
		internetMessageId: m.internetMessageId || null,
		conversationId: m.conversationId || null,
		folder,
		sentAt: new Date(m.sentDateTime || m.receivedDateTime),
		from: a(m.from),
		to: (m.toRecipients || []).map(a),
		cc: (m.ccRecipients || []).map(a),
		subject: m.subject || '',
		bodyText: html ? htmlToText(html) : m.body?.content || '',
		bodyHtml: html || undefined,
		attachmentNames: m.hasAttachments ? ['(attachment)'] : [],
	};
}

export interface SyncPage { messages: InMessage[]; state: Record<string, any>; more: boolean }

/** Reads the next pages of new mail from each folder (resumable: the delta links are kept in `state`). */
export async function readMailbox(address: string, folders: string[], lookbackDays: number, stateIn: Record<string, any>, maxMessages = 500): Promise<SyncPage> {
	const state = { ...stateIn };
	const since = new Date(Date.now() - lookbackDays * 86400_000).toISOString();
	const base = `${GRAPH}/users/${encodeURIComponent(address)}/mailFolders`;
	const messages: InMessage[] = [];
	let more = false;
	for (const folder of folders) {
		const fresh = () => `${base}/${encodeURIComponent(folder)}/messages/delta?$select=${SELECT}&$filter=${encodeURIComponent(`receivedDateTime ge ${since}`)}`;
		let url: string = state[folder]?.next || state[folder]?.delta || fresh();
		while (url) {
			let page: any;
			try {
				page = await graphGet(url, { Prefer: 'outlook.body-content-type="html", odata.maxpagesize=50' });
			} catch (e: any) {
				if (e.status === 410 || /syncStateNotFound|resyncRequired|SyncStateInvalid/i.test(e.message)) { state[folder] = {}; url = fresh(); continue; }
				throw e;
			}
			for (const m of page.value || []) {
				const n = toMessage(m, folder);
				if (n) messages.push(n);
			}
			if (page['@odata.nextLink']) {
				url = page['@odata.nextLink'];
				state[folder] = { next: url };
				if (messages.length >= maxMessages) { more = true; break; }
			} else {
				state[folder] = { delta: page['@odata.deltaLink'] };
				url = '';
			}
		}
		if (more) break;
	}
	return { messages, state, more };
}

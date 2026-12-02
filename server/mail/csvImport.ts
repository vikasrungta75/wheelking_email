/**
 * Imports emails exported from Outlook/Exchange as CSV (columns: mailbox, folder, date, from_name, from_addr, to, cc,
 * subject, thread_subject, attachments, body, file). Used to load history before Microsoft 365 is connected, and
 * for testing. Dates in the file are read in the import time zone (Settings → General; the sample exports are UTC).
 */
import { createHash } from 'node:crypto';
import { readCsv } from './csv';
import { one, q } from '../db';
import { getSettings } from '../settings';
import { ingestBatch, type IngestResult } from './ingest';
import type { InMessage } from './types';

/** "2026-06-28 08:22" in a time zone → Date (UTC). */
export function localToUtc(local: string, tz: string): Date {
	const m = local.match(/^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)(?::(\d\d))?/);
	if (!m) return new Date(local);
	const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
	const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(asUtc));
	const g = (t: string) => +(parts.find((p) => p.type === t)?.value || 0);
	const shown = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
	return new Date(asUtc - (shown - asUtc));
}

const addrs = (s: string) => (s || '').split(/[;,]/).map((x) => x.trim()).filter(Boolean).map((address) => ({ address, name: '' }));

export async function mailboxIdFor(address: string): Promise<number> {
	const a = address.trim().toLowerCase();
	const r = await one<{ id: number }>('select id from mailboxes where address=$1', [a]);
	if (r) return r.id;
	return (await one<{ id: number }>('insert into mailboxes (address) values ($1) returning id', [a]))!.id;
}

export async function importCsv(file: string, onProgress?: (r: IngestResult & { read: number }) => void, opts: { sinceDays?: number; timezone?: string } = {}): Promise<IngestResult & { read: number; skippedOld: number }> {
	const s = await getSettings();
	const tz = opts.timezone || s.general.importTimezone || 'UTC';
	const since = opts.sinceDays ? Date.now() - opts.sinceDays * 86400_000 : 0;
	const total = { stored: 0, duplicates: 0, reports: 0, conversations: 0, rows: 0, read: 0, skippedOld: 0 };
	const batches = new Map<number, InMessage[]>();
	const flush = async (mb: number) => {
		const b = batches.get(mb);
		if (!b?.length) return;
		const r = await ingestBatch(mb, b);
		for (const k of Object.keys(r) as (keyof IngestResult)[]) total[k] += r[k];
		batches.set(mb, []);
		onProgress?.(total);
	};
	const mbCache = new Map<string, number>();
	for await (const r of readCsv(file)) {
		total.read++;
		const sentAt = localToUtc(r.date, tz);
		if (since && sentAt.getTime() < since) { total.skippedOld++; continue; }
		const mbAddr = (r.mailbox || 'imported@local').toLowerCase();
		let mb = mbCache.get(mbAddr);
		if (!mb) { mb = await mailboxIdFor(mbAddr); mbCache.set(mbAddr, mb); }
		const folder = /sent/i.test(r.folder) ? 'sentitems' : (r.folder || 'inbox').toLowerCase();
		const providerId = r.file || createHash('sha1').update(`${r.date}|${r.from_addr}|${r.subject}|${r.body.slice(0, 200)}`).digest('hex');
		const list = batches.get(mb) || [];
		list.push({
			providerId,
			internetMessageId: null,
			conversationId: null,
			folder,
			sentAt,
			from: { address: r.from_addr || '', name: r.from_name || '' },
			to: addrs(r.to),
			cc: addrs(r.cc),
			subject: r.subject || '',
			bodyText: r.body || '',
			attachmentNames: (r.attachments || '').split(';').map((x) => x.trim()).filter(Boolean),
		});
		batches.set(mb, list);
		if (list.length >= 400) await flush(mb);
	}
	for (const mb of batches.keys()) await flush(mb);
	await q("insert into audit_log (action, detail) values ('import_csv', $1)", [`${file}: ${JSON.stringify(total)}`]);
	return total;
}

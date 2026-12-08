/**
 * Import historical email from the CSV exports (one row per email) so the pipeline can analyse them into
 * Historical issues, building the knowledge base and the Performance Matrix trend. The CSV never enters the
 * repository: files are read from the import folder at run time only.
 *
 * Expected columns (header row, case-insensitive): mailbox, folder, date, from_name, from_addr, to, cc,
 * subject, thread_subject, body, file. Extra columns are ignored; only `mailbox`, `date`, `subject` and
 * `body` are required.
 */
import fs from 'node:fs';
import path from 'node:path';
import { readCsvText } from '../csvText';
import type { MailSource, SourceMessage } from './source';

export const importDir = () => {
	const dir = process.env.IMPORT_DIR || path.resolve('import');
	if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
	return dir;
};

export const listImportFiles = () => importDir() && fs.readdirSync(importDir())
	.filter((f) => /\.csv$/i.test(f))
	.map((f) => ({ name: f, size: fs.statSync(path.join(importDir(), f)).size }))
	.sort((a, b) => a.name.localeCompare(b.name));

const addrs = (s: string) => (s || '').split(/[;,]/).map((x) => x.trim()).filter(Boolean);

/** "2026-06-02 00:00" or "2026-06-02" -> that calendar day at noon UTC (so the day is stable in any timezone). */
function parseDay(s: string): Date | null {
	const m = (s || '').match(/(\d{4})-(\d{2})-(\d{2})/);
	if (!m) { const d = new Date(s); return isNaN(+d) ? null : d; }
	return new Date(`${m[1]}-${m[2]}-${m[3]}T12:00:00Z`);
}

export function rowToMessage(r: Record<string, string>, idx: number): SourceMessage | null {
	const mailbox = (r.mailbox || '').toLowerCase().trim();
	const at = parseDay(r.date);
	if (!mailbox || !at || !(r.subject || r.body)) return null;
	return {
		graphId: r.file || `${mailbox}:${idx}`,
		internetMessageId: r.message_id || null, // usually absent in exports -> ledger falls back to a content hash
		conversationId: (r.thread_subject || r.subject || '').toLowerCase().trim() || null,
		receivedAt: at, sentAt: at,
		from: (r.from_addr || mailbox).toLowerCase().trim(), fromName: r.from_name || '',
		to: addrs(r.to), cc: addrs(r.cc),
		subject: r.subject || '(no subject)', body: r.body || '',
		webLink: null, folder: r.folder || 'import',
	};
}

export interface LoadedCsv { byMailbox: Map<string, SourceMessage[]>; mailboxes: string[]; count: number; minDay: string | null; maxDay: string | null; skipped: number }

/** Parse one or more import files into messages grouped by mailbox. */
export function loadCsvFiles(files: string[]): LoadedCsv {
	const byMailbox = new Map<string, SourceMessage[]>();
	let count = 0, skipped = 0, min = '', max = '';
	for (const f of files) {
		const text = fs.readFileSync(path.join(importDir(), path.basename(f)), 'utf8');
		const rows = readCsvText(text);
		rows.forEach((r, i) => {
			const m = rowToMessage(r, count + i);
			if (!m) { skipped++; return; }
			const day = m.receivedAt.toISOString().slice(0, 10);
			if (!min || day < min) min = day;
			if (!max || day > max) max = day;
			const box = (r.mailbox || '').toLowerCase().trim();
			byMailbox.set(box, [...(byMailbox.get(box) || []), m]);
			count++;
		});
	}
	for (const list of byMailbox.values()) list.sort((a, b) => +a.receivedAt - +b.receivedAt);
	return { byMailbox, mailboxes: [...byMailbox.keys()], count, minDay: min || null, maxDay: max || null, skipped };
}

/** A read-only mail source backed by already-parsed CSV messages. */
export function csvSource(byMailbox: Map<string, SourceMessage[]>): MailSource {
	const get = (mailbox: string) => byMailbox.get(mailbox.toLowerCase()) || [];
	return {
		name: 'csv-import',
		async list(mailbox, _folders, since, until) {
			return get(mailbox).filter((m) => m.receivedAt >= since && (!until || m.receivedAt < until));
		},
		async thread(mailbox, conversationId, before, limit) {
			return get(mailbox).filter((m) => m.conversationId === conversationId && m.receivedAt < before).slice(-limit);
		},
	};
}

/** Quick look at a file for the UI: columns present and a small sample, without loading everything into issues. */
export function previewFile(file: string): { columns: string[]; count: number; minDay: string | null; maxDay: string | null; mailboxes: string[]; sample: Record<string, string>[] } {
	const text = fs.readFileSync(path.join(importDir(), path.basename(file)), 'utf8');
	const rows = readCsvText(text);
	const columns = rows[0] ? Object.keys(rows[0]) : [];
	let min = '', max = ''; const boxes = new Set<string>();
	for (const r of rows) { const d = parseDay(r.date); if (d) { const s = d.toISOString().slice(0, 10); if (!min || s < min) min = s; if (!max || s > max) max = s; } if (r.mailbox) boxes.add(r.mailbox.toLowerCase().trim()); }
	return { columns, count: rows.length, minDay: min || null, maxDay: max || null, mailboxes: [...boxes], sample: rows.slice(0, 3) };
}

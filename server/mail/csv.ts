/** Streaming CSV reader (RFC 4180: quoted fields, "" escapes, newlines inside quotes). */
import fs from 'node:fs';

export async function* readCsv(file: string): AsyncGenerator<Record<string, string>> {
	const stream = fs.createReadStream(file, { encoding: 'utf8', highWaterMark: 1 << 20 });
	let header: string[] | null = null;
	let field = '';
	let row: string[] = [];
	let inQuotes = false;
	let pendingQuote = false;
	let first = true;
	const emit = function* (): Generator<Record<string, string>> {
		row.push(field);
		field = '';
		if (!header) header = row.map((h) => h.replace(/^﻿/, '').trim());
		else if (row.length > 1 || row[0] !== '') {
			const o: Record<string, string> = {};
			header.forEach((h, i) => (o[h] = row[i] ?? ''));
			yield o;
		}
		row = [];
	};
	for await (const chunk of stream as AsyncIterable<string>) {
		let s = chunk;
		if (first) { s = s.replace(/^﻿/, ''); first = false; }
		for (let i = 0; i < s.length; i++) {
			const ch = s[i];
			if (pendingQuote) {
				pendingQuote = false;
				if (ch === '"') { field += '"'; continue; }
				inQuotes = false;
			}
			if (inQuotes) {
				if (ch === '"') pendingQuote = true;
				else field += ch;
				continue;
			}
			if (ch === '"') inQuotes = true;
			else if (ch === ',') { row.push(field); field = ''; }
			else if (ch === '\n') yield* emit();
			else if (ch !== '\r') field += ch;
		}
	}
	if (field || row.length) yield* emit();
}

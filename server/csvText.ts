/** CSV text (uploads of entity masters) to objects keyed by the lower-cased header. */
export function readCsvText(text: string): Record<string, string>[] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let inQ = false;
	const s = text.replace(/^﻿/, '');
	for (let i = 0; i < s.length; i++) {
		const ch = s[i];
		if (inQ) {
			if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
			else if (ch === '"') inQ = false;
			else field += ch;
		} else if (ch === '"') inQ = true;
		else if (ch === ',') { row.push(field); field = ''; }
		else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
		else if (ch !== '\r') field += ch;
	}
	if (field || row.length) { row.push(field); rows.push(row); }
	const [head, ...body] = rows.filter((r) => r.some((c) => c.trim()));
	if (!head) return [];
	const keys = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
	return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').trim()])));
}

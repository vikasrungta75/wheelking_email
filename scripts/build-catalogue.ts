/**
 * Builds server/seed/report-families.json from exported mailbox CSV files: one entry per kind of report email,
 * with its group, columns, the column that identifies each line, and how often it arrives.
 *   npm run catalogue -- path/to/emails_part01.csv ...
 * Column names that cannot be split from the run-together header are fixed in COLUMN_OVERRIDES.
 */
import fs from 'node:fs';
import { readCsv } from '../server/mail/csv';
import { parseSubject } from '../server/analysis/subject';
import { tableFromText, splitHeader } from '../server/mail/text';
import { categoryFor, kindFor, entityColumnFor, prettyName } from '../server/analysis/categories';
import { COLUMN_OVERRIDES, FAMILY_NOTES } from '../server/seed/overrides';

interface Acc { n: number; days: Set<string>; resp: number; headers: Map<string, number>; cells: Map<number, number>; recips: Map<string, number>; sample: string; rows: number; att: number }
const acc = new Map<string, Acc>();
let first = '', last = '';
for (const f of process.argv.slice(2)) for await (const r of readCsv(f)) {
	const p = parseSubject(r.subject);
	let a = acc.get(p.key);
	if (!a) acc.set(p.key, (a = { n: 0, days: new Set(), resp: 0, headers: new Map(), cells: new Map(), recips: new Map(), sample: r.subject, rows: 0, att: 0 }));
	a.n++;
	a.days.add(r.date.slice(0, 10));
	if (!first || r.date < first) first = r.date;
	if (r.date > last) last = r.date;
	if (p.responseRequired) a.resp++;
	if (Number(r.attachment_count) > 0) a.att++;
	const t = tableFromText(r.body);
	if (t.rawHeader) a.headers.set(t.rawHeader, (a.headers.get(t.rawHeader) || 0) + 1);
	for (const row of t.rows) a.cells.set(row.length, (a.cells.get(row.length) || 0) + 1);
	a.rows += t.rows.length;
	for (const x of `${r.to};${r.cc}`.split(';').map((s) => s.trim().toLowerCase()).filter(Boolean)) a.recips.set(x, (a.recips.get(x) || 0) + 1);
}
const spanDays = Math.max(1, (new Date(last).getTime() - new Date(first).getTime()) / 86400_000);
const top = <K,>(m: Map<K, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]);
const out: any[] = [];
const mismatch: string[] = [];
for (const [key, a] of [...acc.entries()].sort((x, y) => y[1].n - x[1].n)) {
	const rawHeader = top(a.headers)[0]?.[0] || '';
	const cellCount = top(a.cells)[0]?.[0] || 0;
	let columns = COLUMN_OVERRIDES[key] || splitHeader(rawHeader);
	if (cellCount && columns.length !== cellCount) {
		if (a.n >= 20) mismatch.push(`${a.n} ${key}\n   header: ${rawHeader}\n   split(${columns.length}): ${columns.join(' | ')}  cells: ${cellCount}`);
		columns = columns.length > cellCount ? columns.slice(0, cellCount) : [...columns, ...Array.from({ length: cellCount - columns.length }, (_, i) => `Column ${columns.length + i + 1}`)];
	}
	const note = FAMILY_NOTES[key] || {};
	out.push({
		key,
		name: note.name || prettyName(key),
		category: note.category || categoryFor(key),
		kind: note.kind || kindFor(key, a.resp > 0),
		action_required: a.resp > 0,
		alert: !!note.alert,
		entity_column: note.entity_column !== undefined ? note.entity_column : entityColumnFor(columns),
		columns,
		description: note.description || '',
		// no addresses or sample subjects: the repository is shared
		stats: { emails: a.n, per_day: +(a.n / spanDays).toFixed(1), days_seen: a.days.size, rows: a.rows, with_attachment: a.att },
	});
}
fs.writeFileSync('server/seed/report-families.json', JSON.stringify(out, null, 1));
console.log(`${out.length} families from ${first} to ${last}`);
if (mismatch.length) console.log('Column mismatches (add to COLUMN_OVERRIDES):\n' + mismatch.join('\n'));

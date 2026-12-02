// Dev helper: lists the report families found in exported CSV files.  tsx scripts/families-probe.ts <csv>...
import { readCsv } from '../server/mail/csv';
import { parseSubject } from '../server/analysis/subject';
const c = new Map<string, number>();
const ex = new Map<string, string>();
for (const f of process.argv.slice(2)) for await (const r of readCsv(f)) {
	const p = parseSubject(r.subject);
	c.set(p.key, (c.get(p.key) || 0) + 1);
	if (!ex.has(p.key)) ex.set(p.key, `${r.subject} | team=${p.team} div=${p.division} person=${p.person} branch=${p.branch} count=${p.count}`);
}
const sorted = [...c.entries()].sort((a, b) => b[1] - a[1]);
console.log(sorted.length, 'families');
for (const [k, n] of sorted) console.log(n, '|', k, '||', ex.get(k));

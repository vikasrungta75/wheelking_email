/**
 * Imports exported mailbox files (the emails_partNN.csv format, or ZIPs of them, or a folder) into the database:
 *   npm run import-csv -- C:\data\emails_part01.csv C:\data\emails_part02.zip
 *   npm run load-samples                       (the five sample exports in samples/)
 *   npm run import-csv -- --tz=Asia/Kolkata file.csv   (time zone of the dates in the file; default Settings → General, UTC)
 *   npm run import-csv -- --days=15 C:\data          (only emails from the last 15 days, counted back from today)
 * Report emails are read by the rules straight away; the AI reads the latest ones when the app runs (Settings → AI).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import '../server/env';
import { ensureSchema, getPool } from '../server/db';
import { seedAll } from '../server/setup';
import { importCsv } from '../server/mail/csvImport';
import { evaluateAlerts } from '../server/analysis/alerts';

const args = process.argv.slice(2);
const tz = args.find((a) => a.startsWith('--tz='))?.slice(5);
const sinceDays = Number(args.find((a) => a.startsWith('--days='))?.slice(7)) || undefined;
const inputs = args.filter((a) => !a.startsWith('--'));
if (!inputs.length) { console.error('Name the CSV or ZIP files (or a folder) to load.'); process.exit(1); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wk-import-'));
const files: string[] = [];
const add = (f: string) => {
	if (fs.statSync(f).isDirectory()) { for (const x of fs.readdirSync(f).sort()) if (/\.(csv|zip)$/i.test(x)) add(path.join(f, x)); return; }
	if (/\.zip$/i.test(f)) {
		for (const [n, data] of Object.entries(unzipSync(new Uint8Array(fs.readFileSync(f))))) {
			if (!/\.csv$/i.test(n) || n.startsWith('__MACOSX')) continue;
			const out = path.join(tmp, `${path.basename(f, '.zip')}-${path.basename(n)}`);
			fs.writeFileSync(out, data);
			files.push(out);
		}
	} else files.push(f);
};
for (const i of inputs) add(path.resolve(i));

await ensureSchema();
await seedAll();
for (const f of files) {
	const t = Date.now();
	let last = 0;
	const r = await importCsv(f, (p) => { if (p.read - last >= 2000) { last = p.read; process.stdout.write(`\r${path.basename(f)}: ${p.read} read, ${p.stored} stored, ${p.rows} table lines`); } }, { timezone: tz, sinceDays });
	console.log(`\r${path.basename(f)}: ${r.stored} stored, ${r.duplicates} already there, ${r.rows} table lines, in ${Math.round((Date.now() - t) / 1000)}s          `);
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log('Alerts raised:', await evaluateAlerts());
await getPool().end();

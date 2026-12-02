/**
 * Imports exported mailbox CSV files (the emails_partNN.csv format) into the database:
 *   npm run import-csv -- C:\data\emails_part01.csv C:\data\emails_part02.csv
 * Report emails are analysed straight away with rules; conversations wait for the AI (the worker).
 */
import '../server/env';
import { ensureSchema, getPool } from '../server/db';
import { seedAll } from '../server/setup';
import { importCsv } from '../server/mail/csvImport';
import { evaluateAlerts } from '../server/analysis/alerts';

await ensureSchema();
await seedAll();
for (const f of process.argv.slice(2)) {
	const t = Date.now();
	let last = 0;
	const r = await importCsv(f, (p) => { if (p.read - last >= 2000) { last = p.read; process.stdout.write(`\r${f}: ${p.read} read, ${p.stored} stored, ${p.rows} table lines`); } });
	console.log(`\r${f}: ${JSON.stringify(r)} in ${Math.round((Date.now() - t) / 1000)}s`);
}
console.log('alerts raised:', await evaluateAlerts());
await getPool().end();

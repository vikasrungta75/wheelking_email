/**
 * Checks without the AI. Needs an empty test database:  TEST_DATABASE_URL=postgres://…/wkmail_test npm test
 */
import assert from 'node:assert/strict';
import '../server/env';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || '';
if (!process.env.DATABASE_URL) { console.error('Set TEST_DATABASE_URL to an empty test database'); process.exit(1); }
const { ensureSchema, getPool, q } = await import('../server/db');
const { seedAll } = await import('../server/setup');
const { parseSubject } = await import('../server/analysis/subject');
const { tableFromText, tableFromHtml, redact } = await import('../server/mail/text');
const { ingestBatch } = await import('../server/mail/ingest');
const { analyseThread } = await import('../server/analysis/threads');
const { saveSettings } = await import('../server/settings');
const { localToUtc } = await import('../server/mail/csvImport');

let ok = 0;
const t = async (name: string, fn: () => any) => { await fn(); ok++; console.log(`✓ ${name}`); };

await t('subject: team, division, count', () => {
	const p = parseSubject('(M & M) - TEAM7 Waiting Time Alert. Count: 2 - RESPONSE REQUIRED');
	assert.equal(p.key, 'Waiting Time Alert'); assert.equal(p.team, 'TEAM 7'); assert.equal(p.division, 'M&M'); assert.equal(p.count, 2); assert.ok(p.responseRequired);
	const q2 = parseSubject('Team1(A) Late Loads for Pickup. Count: 1 - RESPONSE REQUIRED');
	assert.equal(q2.key, 'Late Loads for Pickup'); assert.equal(q2.team, 'TEAM 1 (A)');
});
await t('subject: person and truck taken out', () => {
	assert.equal(parseSubject('POD not Uploaded Report - SAMANTHA FALCON - RESPONSE REQUIRED').person, 'SAMANTHA FALCON');
	assert.equal(parseSubject('Alert 1 - Truck Out of Yard without Trip. Truck: 21090 Category: undefined').key, 'Truck Out of Yard without Trip');
	assert.equal(parseSubject('Trucks Dispatched without Drivers. Dispatcher: AMAN YADAV - RESPONSE REQUIRED').person, 'AMAN YADAV');
	assert.equal(parseSubject('T-Check Invoice Not Uploaded as of 2026-06-07. Count: 4').key, 'T-Check Invoice Not Uploaded as of <d>');
});
await t('tables from text and HTML', () => {
	const tt = tableFromText('Dear All,\n\n   CustomerOrder No\n\n\tBRP\t456273\n\n\tFORD\t456811\n\nNOTE: This is a system generated mail');
	assert.equal(tt.rows.length, 2); assert.deepEqual(tt.rows[1], ['FORD', '456811']);
	const th = tableFromHtml('<table><tr><th>Truck</th><th>Yard</th></tr><tr><td>21090</td><td>AURORA &amp; CO</td></tr></table>');
	assert.deepEqual(th, { header: ['Truck', 'Yard'], rows: [['21090', 'AURORA & CO']] });
});
await t('redaction before the AI', () => {
	const r = redact('card 4111 1111 1111 1111, password: hunter2, SIN 123-456-789, order 457520');
	assert.ok(!r.includes('4111') && !r.includes('hunter2') && !r.includes('123-456-789')); assert.ok(r.includes('457520'));
});
await t('local time to UTC (Toronto, summer)', () => assert.equal(localToUtc('2026-06-28 08:22', 'America/Toronto').toISOString(), '2026-06-28T12:22:00.000Z'));

await ensureSchema();
await q('truncate messages, threads, report_rows, alerts restart identity cascade');
await seedAll();
await saveSettings('ai', { provider: 'rules' });
const mb = (await q<any>("insert into mailboxes (address) values ('test@wheelkingtranshaul.com') on conflict (address) do update set enabled=true returning id"))[0].id;
const report = {
	providerId: 'r1', internetMessageId: '<r1@x>', conversationId: null, folder: 'sentitems', sentAt: new Date('2026-08-05T14:00:00Z'),
	from: { address: 'reports@wheelkingtranshaul.com', name: '' }, to: [{ address: 'team2@wheelkingtranshaul.com', name: '' }], cc: [],
	subject: 'TEAM2 Late Loads for Delivery. Count: 1 - RESPONSE REQUIRED', attachmentNames: [],
	bodyText: 'Dear All,\n   CustomerOrder NoProbill No\n\tBRP\t456273\t813324\tDELIVER...\tX\t2026-08-05 14:00\t-\t1\t\t\t3471\tToronto\t6077 - DRIVER\t-\nNOTE: This is a system generated mail so please do not reply to this email',
};
await t('report email → family, team, one table line keyed by order', async () => {
	const r = await ingestBatch(mb, [report]);
	assert.equal(r.reports, 1); assert.equal(r.rows, 1);
	const row = (await q<any>('select * from report_rows'))[0];
	assert.equal(row.family_key, 'Late Loads for Delivery'); assert.equal(row.entity_key, '456273'); assert.equal(row.team, 'TEAM 2'); assert.equal(row.cells.Customer, 'BRP');
});
await t('duplicates skipped (same message in both mailboxes)', async () => {
	const r = await ingestBatch(mb, [{ ...report, providerId: 'r1-copy' }]);
	assert.equal(r.duplicates, 1);
});
await t('people email → conversation, rated by the rules engine', async () => {
	const base = { internetMessageId: null, conversationId: 'conv-1', folder: 'inbox', cc: [], attachmentNames: [] };
	await ingestBatch(mb, [
		{ ...base, providerId: 'p1', sentAt: new Date('2026-08-05T15:00:00Z'), from: { address: 'ops@customer.com', name: 'Ops' }, to: [{ address: 'cs@wheelkingtranshaul.com', name: '' }], subject: 'Load 456273 late again', bodyText: 'This load is late again and our line is down. We will file a claim.' },
		{ ...base, providerId: 'p2', sentAt: new Date('2026-08-05T16:00:00Z'), from: { address: 'cs@wheelkingtranshaul.com', name: 'CS' }, to: [{ address: 'ops@customer.com', name: '' }], subject: 'RE: Load 456273 late again', bodyText: 'Sorry, the truck will arrive at 18:00.' },
	]);
	const th = (await q<any>('select * from threads'))[0];
	assert.equal(th.message_count, 2); assert.equal(th.external_party, 'ops@customer.com');
	assert.equal(await analyseThread(th.id), 'rules');
	assert.equal((await q<any>('select rag from threads where id=$1', [th.id]))[0].rag, 'red');
});
console.log(`\n${ok} checks passed`);
await getPool().end();

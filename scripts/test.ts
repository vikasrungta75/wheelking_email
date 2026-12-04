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
const { sealSecret } = await import('../server/settings');
const http = await import('node:http');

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
await t('local time to UTC (Toronto, summer; UTC exports)', () => {
	assert.equal(localToUtc('2026-06-28 08:22', 'America/Toronto').toISOString(), '2026-06-28T12:22:00.000Z');
	assert.equal(localToUtc('2026-06-28 08:22', 'UTC').toISOString(), '2026-06-28T08:22:00.000Z');
});
const { dimensionsOf, groupFor, DEFAULT_RULES, validateRules } = await import('../server/rules');
await t('rules: dimensions, groups, bad patterns rejected', () => {
	const d = dimensionsOf({ 'Truck No': '21090', Driver: '6077 - JOHN DOE', Customer: 'BRP', 'Truck Location': 'Toronto' }, DEFAULT_RULES);
	assert.equal(d.truck, '21090'); assert.equal(d.driver, 'JOHN DOE'); assert.equal(d.customer, 'BRP'); assert.equal(d.location, 'Toronto');
	assert.equal(groupFor('Late Loads for Delivery', DEFAULT_RULES), 'service');
	assert.throws(() => validateRules({ ...DEFAULT_RULES, kpiPattern: '(' }));
});

await ensureSchema();
await q('truncate messages, threads, report_rows, alerts, ai_checks, digests, ai_usage restart identity cascade');
await q("delete from settings where key in ('ai','rules')");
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
// ── The AI reading report emails, against a stand-in for the Claude and Gemini APIs ──
let claudeMode: 'ok' | 'down' = 'ok';
const calls = { claude: 0, gemini: 0 };
const reading = (lines: number, extra: any = {}) => ({ report_name: 'Late loads', matches_catalogue: true, team: 'TEAM 2', division: '', person: '', count_stated: 1, lines_found: lines,
	columns: ['Customer', 'Order No'], identifying_column: 'Order No', summary: '1 late load for TEAM 2.', severity: 'amber', severity_reason: 'A load is late.', notable: [], data_errors: [], items: [], ...extra });
const mock = http.createServer(async (req, res) => {
	let body = ''; for await (const c of req) body += c;
	const prompt = JSON.stringify(JSON.parse(body || '{}'));
	const noLines = prompt.includes('The rules found no lines');
	const r = noLines ? reading(2, { items: [{ key: 'A1', truck: '700' }, { key: 'A2', truck: '701' }], columns: ['Unit', 'Status'], identifying_column: 'Unit' }) : reading(1);
	if (req.url!.startsWith('/v1/messages')) {
		calls.claude++;
		if (claudeMode === 'down') { res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'invalid x-api-key' } })); return; }
		res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ content: [{ type: 'tool_use', name: 'record', input: r }], usage: { input_tokens: 100, output_tokens: 50 } }));
	} else {
		calls.gemini++;
		res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(r) }] } }], usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 40 } }));
	}
});
await new Promise<void>((ok2) => mock.listen(0, '127.0.0.1', () => ok2()));
const base = `http://127.0.0.1:${(mock.address() as any).port}`;
process.env.ANTHROPIC_BASE_URL = base; process.env.GEMINI_BASE_URL = base;
await saveSettings('ai', { provider: 'anthropic', anthropicKeyEnc: sealSecret('test-claude'), geminiKeyEnc: sealSecret('test-gemini'), fallbackProvider: 'gemini', fallbackModel: 'gemini-test', readReports: true, readBackDays: 30 });
const { readPendingReports } = await import('../server/analysis/reportReading');
const { clearAiPause } = await import('../server/ai/llm');

await t('AI reads report emails; an identical email reuses the reading', async () => {
	await ingestBatch(mb, [{ ...report, providerId: 'r2', internetMessageId: '<r2@x>', sentAt: new Date('2026-08-05T15:00:00Z') }]);
	const r = await readPendingReports(30_000);
	assert.equal(r.read + r.cached, 2); assert.ok(r.cached >= 1);
	const m = (await q<any>("select ai_status, ai_reading from messages where is_system order by id"));
	assert.ok(m.every((x) => ['done', 'cached'].includes(x.ai_status))); assert.equal(m[0].ai_reading.summary, '1 late load for TEAM 2.');
});
await t('where the rules found no lines, the AI\'s lines are stored and an AI check opened', async () => {
	await ingestBatch(mb, [{ ...report, providerId: 'r3', internetMessageId: '<r3@x>', subject: 'Brand New Robot Report', bodyText: 'Units listed below\n\nNOTE: This is a system generated mail so please do not reply to this email' }]);
	await readPendingReports(30_000);
	const rows = await q<any>("select * from report_rows where source='ai' order by entity_key");
	assert.equal(rows.length, 2); assert.equal(rows[0].truck, '700');
	assert.ok((await q<any>("select 1 from ai_checks where kind='no_lines'")).length);
});
await t('Claude failing falls back to Gemini', async () => {
	claudeMode = 'down'; clearAiPause();
	await ingestBatch(mb, [{ ...report, providerId: 'r4', internetMessageId: '<r4@x>', bodyText: report.bodyText.replace('BRP', 'FORD') }]);
	const before = calls.gemini;
	const r = await readPendingReports(30_000);
	assert.equal(r.read, 1); assert.ok(calls.gemini > before);
	assert.equal((await q<any>("select ai_model from messages where provider_id='r4'"))[0].ai_model, 'gemini-test');
	claudeMode = 'ok'; clearAiPause();
});
const { purgeOldEmails } = await import('../server/worker');
const { persistentIssues, repeatOffenders } = await import('../server/analysis/issues');
await t('emails older than 90 days lose their content; report lines and analysis stay', async () => {
	await ingestBatch(mb, [{ ...report, providerId: 'old', internetMessageId: '<old@x>', sentAt: new Date('2026-04-01T14:00:00Z') }]);
	const n = await purgeOldEmails(90);
	assert.equal(n, 1);
	const m = (await q<any>("select body_text, purged_at, family_key, row_count from messages where provider_id='old'"))[0];
	assert.equal(m.body_text, ''); assert.ok(m.purged_at); assert.equal(m.family_key, 'Late Loads for Delivery'); assert.equal(m.row_count, 1);
	assert.equal((await q<any>("select count(*)::int n from report_rows r join messages m on m.id=r.message_id where m.provider_id='old'"))[0].n, 1);
});
await t('persistent issues and repeat offenders', async () => {
	const iss = await persistentIssues({ from: '2026-03-01', to: '2026-08-06', minDays: 2 });
	assert.ok(iss.find((i) => i.entity_key === '456273' && i.days === 2 && i.comebacks === 2));
	const off = await repeatOffenders({ from: '2026-03-01', to: '2026-08-06', dim: 'truck', minDays: 2 });
	assert.ok(off.find((o) => o.value === '3471'));
});
await t('health readers: alert level, threshold, value, errors, mail events', async () => {
	const X = await import('../server/analysis/extract');
	assert.equal(X.alertLevel('Alert 3 - Truck Out of Yard without Trip. Truck: 21090 Category: undefined'), 3);
	assert.equal(X.thresholdOf('Outside Carrier Crossing - Time not Updated after 6 hours. Arranged By: LEO MACK. Count: 4. Threshold: RED'), 'red');
	assert.equal(X.subjectValue('Orders Audited but not Invoiced. Order Value: 512,331.20, Pending Count:301 - RESPONSE REQUIRED'), 512331.2);
	assert.deepEqual(X.errorInfo('Late Loads for Delivery. Date: 2026-10-01 Error Email', 'Error:\n\nError Info: Timeout: Request failed to complete in 100000ms\n'), { type: 'timeout', text: 'Timeout: Request failed to complete in 100000ms' });
	assert.equal(X.classifyError('connect ETIMEDOUT 192.168.11.123:5432'), 'connection');
	assert.equal(X.classifyError('data.map is not a function'), 'code');
	assert.equal(X.errorInfo('Trip Event Update BOT Stopped', '')?.type, 'robot_stopped');
	const b = X.mailEventOf('Undeliverable: T-Check Invoice Not Uploaded as of 2026-11-26. Count: 1', "Your message to gkullar@wheelkingtranshaul.com couldn't be delivered.");
	assert.equal(b?.kind, 'bounce'); assert.deepEqual(b?.addresses, ['gkullar@wheelkingtranshaul.com']);
	assert.equal(X.mailEventOf('RE: Alert 1 - Truck Out of Yard without Trip. Truck: 11009', '')?.kind, 'reply');
	assert.ok(X.NOT_A_REPORT.test('RE: POD not Uploaded Consolidated Report. Count: 68'));
});
await t('ingest: replies, bounces and recipients recorded; reply is not a report', async () => {
	const sys = 'NOTE: This is a system generated mail so please do not reply to this email';
	await ingestBatch(1, [
		{ providerId: 'hb1', internetMessageId: '<hb1@x>', conversationId: null, folder: 'sentitems', sentAt: new Date('2026-08-05T13:00:00Z'), from: { address: 'reports@wheelkingtranshaul.com', name: '' }, to: [{ address: 'a@wheelkingtranshaul.com', name: '' }, { address: 'b@wheelkingtranshaul.com', name: '' }], cc: [], subject: 'Alert 2 - Truck Out of Yard without Trip. Category: ##LRD-SOLO## Truck: 11009 - RESPONSE REQUIRED', bodyText: `Dear All,\n\n   TruckCategoryPlate #YardAddress\n\n\t11009\tLRD-SOLO\tR524565 TX\tLAREDO YARD\t78045\n\n${sys}`, bodyHtml: '', attachmentNames: [] },
		{ providerId: 'hb2', internetMessageId: '<hb2@x>', conversationId: 'c-hb2', folder: 'inbox', sentAt: new Date('2026-08-05T14:00:00Z'), from: { address: 'gk@wheelkingtranshaul.com', name: '' }, to: [{ address: 'reports@wheelkingtranshaul.com', name: '' }], cc: [], subject: 'RE: Alert 2 - Truck Out of Yard without Trip. Category: ##LRD-SOLO## Truck: 11009 - RESPONSE REQUIRED', bodyText: `Moved to the yard.\n\n> ${sys}`, bodyHtml: '', attachmentNames: [] },
		{ providerId: 'hb3', internetMessageId: '<hb3@x>', conversationId: 'c-hb3', folder: 'junkemail', sentAt: new Date('2026-08-05T15:00:00Z'), from: { address: 'microsoftexchange@wheelkingtranshaul.com', name: '' }, to: [{ address: 'reports@wheelkingtranshaul.com', name: '' }], cc: [], subject: 'Undeliverable: Alert 2 - Truck Out of Yard without Trip', bodyText: "Your message to gone@wheelkingtranshaul.com couldn't be delivered.", bodyHtml: '', attachmentNames: [] },
	] as any);
	const m = (await q<any>("select is_system, alert_level from messages where provider_id='hb1'"))[0];
	assert.equal(m.is_system, true); assert.equal(m.alert_level, 2);
	assert.equal((await q<any>("select is_system from messages where provider_id='hb2'"))[0].is_system, false);
	assert.equal((await q<any>("select count(*)::int n from mail_events where kind='reply' and family_key='Truck Out of Yard without Trip'"))[0].n, 1);
	assert.equal((await q<any>("select count(*)::int n from mail_events where kind='bounce' and address='gone@wheelkingtranshaul.com'"))[0].n, 1);
	assert.equal((await q<any>("select sum(emails)::int n from recipient_daily where address in ('a@wheelkingtranshaul.com','b@wheelkingtranshaul.com')"))[0].n, 2);
});
await t('health, accountability and business figures run', async () => {
	const H = await import('../server/analysis/health');
	const A = await import('../server/analysis/accountability');
	const B = await import('../server/analysis/business');
	await H.learnSchedules();
	const hb = await H.heartbeat('2026-08-01', '2026-08-06');
	assert.ok(Array.isArray(hb.perDay) && hb.perDay.length === 6);
	assert.ok((await H.robots('2026-06-01', '2026-08-06')).totals);
	const mail = await H.mailHealth('2026-06-01', '2026-08-06');
	assert.ok(mail.bounces.find((x: any) => x.address === 'gone@wheelkingtranshaul.com'));
	assert.ok((await H.dataQuality('2026-06-01', '2026-08-06')).score >= 0);
	const sc = await A.scorecard({ from: '2026-06-01', to: '2026-08-06' });
	assert.ok(Array.isArray(sc.people));
	const r = await A.responses('2026-06-01', '2026-08-06', 'America/Toronto');
	assert.ok(r.replies >= 1);
	const y = await B.yard('2026-08-01', '2026-08-06');
	assert.ok(y.truck_days >= 1 && y.levels.find((l: any) => l.level === 2)?.truck_days === 1);
	await B.customers('2026-06-01', '2026-08-06'); await B.detention('2026-06-01', '2026-08-06'); await B.pipeline('2026-08-06'); await B.drift('2026-08-06');
	const dep = await B.departmentReport('operations', '2026-08-06');
	assert.ok(dep.narrative.includes('Operations'));
});
mock.close();
console.log(`\n${ok} checks passed`);
await getPool().end();

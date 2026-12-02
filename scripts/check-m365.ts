/**
 * Checks the Microsoft 365 connection from the command line:  npm run check-m365
 * Signs in with MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET (from .env, or Settings → Mailboxes), then for each
 * mailbox in MAILBOXES (or Settings) reads the folder sizes and the subjects of the 3 newest emails. Read-only.
 *   npm run check-m365 -- --sync      also reads new mail into the database once (same as the app's worker)
 */
import '../server/env';
import { ensureSchema, getPool, q } from '../server/db';
import { seedAll } from '../server/setup';
import { microsoftConfigured, testMailbox, msConfig } from '../server/mail/graph';
import { syncMailboxes } from '../server/worker';

await ensureSchema();
await seedAll();
if (!(await microsoftConfigured())) {
	console.error('Microsoft 365 is not set up: fill in MS_TENANT_ID, MS_CLIENT_ID and MS_CLIENT_SECRET in .env (docs/MICROSOFT_365_SETUP.md).');
	process.exit(1);
}
const c = await msConfig();
console.log(`Tenant ${c.tenantId}, app ${c.clientId}`);
const boxes = await q<any>('select id, address, enabled, folders from mailboxes order by id');
let ok = true;
for (const b of boxes.filter((x) => x.enabled)) {
	const r = await testMailbox(b.address);
	if (r.ok) console.log(`✓ ${b.address}: ${r.inbox} in Inbox${r.sent != null ? `, ${r.sent} in Sent Items` : ''}`);
	else { ok = false; console.log(`✗ ${b.address}: ${r.reason}`); }
}
if (ok && process.argv.includes('--sync')) {
	console.log('Reading new mail (this can take a while the first time)…');
	console.log(await syncMailboxes(10 * 60_000));
}
await getPool().end();
process.exit(ok ? 0 : 1);

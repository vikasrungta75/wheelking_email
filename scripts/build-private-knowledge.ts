/**
 * Writes Wheel King's own knowledge documents (yards, customers, who receives which reports, dispatchers) from the
 * emails loaded in the database into server/seed/kb-private/. They replace the general versions in server/seed/kb
 * with the same slug when the app first starts (or Knowledge & Skills → Restore Ravity's versions).
 *   npm run private-knowledge
 * Names and roles the data cannot tell (who is the CEO, customer tiers) are marked "to confirm".
 */
import fs from 'node:fs';
import path from 'node:path';
import '../server/env';
import { q, getPool } from '../server/db';

const out = path.resolve('server/seed/kb-private');
fs.mkdirSync(out, { recursive: true });
const span = (await q<any>('select min(sent_at) a, max(sent_at) b, count(*)::int n from messages where is_system'))[0];
const days = Math.max(1, Math.round((new Date(span.b).getTime() - new Date(span.a).getTime()) / 86400_000));
const period = `${new Date(span.a).toISOString().slice(0, 10)} to ${new Date(span.b).toISOString().slice(0, 10)}`;
const doc = (file: string, slug: string, kind: string, title: string, usedFor: string, body: string) =>
	fs.writeFileSync(path.join(out, file), `---\nslug: ${slug}\nkind: ${kind}\ntitle: ${title}\nused_for: ${usedFor}\n---\n${body.trim()}\n`);

// ── Company ──────────────────────────────────────────────────────────────────
const yards = await q<any>(`select location, count(*)::int n from report_rows where family_key='Truck Out of Yard without Trip' and location is not null group by 1 order by 2 desc limit 20`);
const customers = await q<any>(`select customer, count(*)::int n from report_rows where customer is not null group by 1 order by 2 desc limit 15`);
const teams = await q<any>(`select team, count(*)::int n from messages where team is not null group by 1 order by 1`);
const divisions = await q<any>(`select division, count(*)::int n from messages where division is not null group by 1 order by 2 desc`);
const groups = await q<any>(`select rf.category, count(*)::int n from messages m join report_families rf on rf.key=m.family_key group by 1 order by 2 desc`);
doc('10-knowledge-company.md', 'company', 'knowledge', 'Wheel King TransHaul at a glance', 'threads, digest, reports, reading', `
Wheel King TransHaul Inc. (WK), head office Milton, Ontario, with its sister carrier M&M Carriers (M&M, mandmcarriers.com) and Wheel King Logistics. Operations in Canada, the USA and Mexico, including cross-border freight through Laredo / Nuevo Laredo. How M&M is reported (together with WK or separately) is to confirm with Wheel King.

Systems that send reports: the TMS (orders, probills, trips, contracts), MIR (maintenance), Samsara (telematics and geofences), BVD (fuel cards), T-Chek (driver expenses), and the Trip Event Update BOT. All report emails come from reports@wheelkingtranshaul.com; nobody replies to them: action is taken in the TMS (the platform tracks what was raised and whether it cleared, not replies).

Volumes in the sample (${period}, ${days} days): ${span.n.toLocaleString('en-CA')} report emails, about ${Math.round(span.n / days)} a day, in ${(await q<any>('select count(*)::int n from report_families'))[0].n} kinds of report. By group: ${groups.map((g) => `${g.category} ${Math.round(g.n / days)}/day`).join(', ')}.

Dispatch teams seen in report subjects: ${teams.map((t) => t.team).join(', ')}. "(A)" and "(B)" are shifts. "Team" inside a load line means a two-driver truck, not a dispatch team.
Divisions seen: ${divisions.map((d) => `${d.division} (${d.n.toLocaleString('en-CA')} emails)`).join(', ')}.

Yards (from Truck Out of Yard without Trip, most alerts first): ${yards.map((y) => y.location).join('; ')}.

Customers that appear most in exception reports (lines in the sample): ${customers.map((c) => `${c.customer} (${c.n.toLocaleString('en-CA')})`).join('; ')}. "(M&M)" or "-MM" after a name = the M&M Carriers account; "(WKTV)" = to confirm.
`);

// ── Recipients ───────────────────────────────────────────────────────────────
const rec = await q<any>(`
	with d as (select a addr, m.family_key from messages m, unnest(string_to_array(m.to_addrs || case when m.cc_addrs<>'' then '; '||m.cc_addrs else '' end, '; ')) a where m.is_system and a <> ''),
	t as (select addr, count(*)::int n from d group by 1),
	f as (select addr, family_key, count(*)::int n, row_number() over (partition by addr order by count(*) desc) rn from d group by 1,2)
	select t.addr, t.n, string_agg(rf.name || ' (' || f.n || ')', '; ' order by f.n desc) top
	from t join f on f.addr=t.addr and f.rn <= 4 join report_families rf on rf.key=f.family_key group by 1,2 order by 2 desc limit 60`);
doc('14-knowledge-recipients.md', 'recipients', 'knowledge', 'Who receives which reports', 'digest', `
Who the report emails go to in the sample (${period}), most first: report emails a day, and the reports they receive most. Names and roles are to confirm with Wheel King (SOW section 2.2); add them after the address, e.g. "msarna@ — <name>, <role>".

${rec.map((r) => `- ${r.addr}: about ${Math.round(r.n / days)} a day. ${r.top}. Name and role: to confirm`).join('\n')}
`);

// ── Customers ────────────────────────────────────────────────────────────────
const cust = await q<any>(`
	select r.customer, count(*)::int lines, count(distinct r.day)::int days, string_agg(distinct rf.name, '; ') reports
	from report_rows r join report_families rf on rf.key=r.family_key where r.customer is not null and rf.kind='exception'
	group by 1 order by 2 desc limit 40`);
doc('15-knowledge-customers.md', 'customers', 'knowledge', 'Customer list and tiers', 'threads, digest, reading', `
Customers named in the exception reports of the sample (${period}), by number of report lines. Tiers (key / standard), account managers and email domains are to be provided by Wheel King (SOW section 2.2); until then treat the first 15 as key accounts by volume.

${cust.map((c, i) => `- ${c.customer}: ${c.lines.toLocaleString('en-CA')} lines on ${c.days} days. Tier: ${i < 15 ? 'key by volume (to confirm)' : 'to confirm'}. Reports: ${String(c.reports).split('; ').slice(0, 4).join(', ')}`).join('\n')}
`);

// ── Dispatchers and people named in reports ─────────────────────────────────
const people = await q<any>(`
	select r.person, count(*)::int lines, string_agg(distinct r.team, ', ') teams,
		(select string_agg(name, '; ') from (select rf.name from report_rows r2 join report_families rf on rf.key=r2.family_key where r2.person=r.person group by 1 order by count(*) desc limit 3) x) reports
	from report_rows r where r.person is not null group by 1 order by 2 desc limit 50`);
doc('16-knowledge-people.md', 'people', 'knowledge', 'Dispatchers and people named in reports', 'digest, threads', `
People named in report subjects or in the Dispatcher / Arranged By / Created By columns of the sample (${period}), with their teams and the reports that name them most. Roles are to confirm.

${people.map((p) => `- ${p.person}${p.teams ? ` (${p.teams})` : ''}: ${p.lines.toLocaleString('en-CA')} lines. ${p.reports}`).join('\n')}
`);

console.log(`Written to ${out}`);
await getPool().end();

/**
 * Stores emails and analyses the system-generated reports with rules (no AI needed):
 *   report emails  → report family, team/division/person/count from the subject, one report_row per table line
 *   other emails   → grouped into conversation threads, which the AI analyses later (worker)
 * Duplicates (same message in both mailboxes, or read twice) are skipped by the internet message id.
 */
import type pg from 'pg';
import { createHash } from 'node:crypto';
import { tx } from '../db';
import { getSettings } from '../settings';
import { parseSubject } from '../analysis/subject';
import { ensureFamily, setFamilyColumns, families } from '../analysis/families';
import { alertLevel, thresholdOf, subjectValue, errorInfo, mailEventOf, NOT_A_REPORT } from '../analysis/extract';
import { getRules, isSystemBody, identifyingColumnFor, isIgnoredKey, dimensionsOf, type RulesConfig } from '../rules';
import { tableFromHtml, tableFromText, threadSubject, normAddr } from './text';
import type { InMessage } from './types';

export interface IngestResult { stored: number; duplicates: number; reports: number; conversations: number; rows: number }

export async function ingestBatch(mailboxId: number, msgs: InMessage[]): Promise<IngestResult> {
	const s = await getSettings();
	const systemSenders = new Set(s.general.systemSenders.map((x) => x.toLowerCase()));
	const internal = s.general.internalDomains.map((d) => d.toLowerCase());
	const rules = await getRules();
	const res: IngestResult = { stored: 0, duplicates: 0, reports: 0, conversations: 0, rows: 0 };
	await tx(async (c) => {
		for (const m of msgs) {
			const fromAddr = normAddr(m.from.address);
			// A reply, bounce or out-of-office about a report quotes the report text, so the body marker alone is not enough
			const isSystem = systemSenders.has(fromAddr) ? !/^\s*(automatic reply|undeliverable)/i.test(m.subject || '') : !NOT_A_REPORT.test(m.subject || '') && isSystemBody(m.bodyText, rules);
			const ins = await c.query(
				`insert into messages (mailbox_id, provider_id, internet_message_id, conversation_id, folder, sent_at, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, attachment_names, is_system)
				 values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) on conflict do nothing returning id`,
				[mailboxId, m.providerId, m.internetMessageId, m.conversationId, m.folder, m.sentAt, fromAddr, m.from.name || '',
					m.to.map((a) => normAddr(a.address)).join('; '), m.cc.map((a) => normAddr(a.address)).join('; '), m.subject || '',
					m.bodyText || '', m.attachmentNames.join('; '), isSystem],
			);
			if (!ins.rows.length) { res.duplicates++; continue; }
			const id = ins.rows[0].id as number;
			res.stored++;
			if (isSystem) {
				res.rows += await storeReport(c, id, m, s.general.timezone, rules);
				res.reports++;
			} else {
				await storeConversation(c, id, mailboxId, m, internal);
				await storeMailEvent(c, id, m, fromAddr);
				res.conversations++;
			}
		}
	});
	return res;
}

async function storeReport(c: pg.PoolClient, id: number, m: InMessage, tz: string, rules: RulesConfig): Promise<number> {
	const p = parseSubject(m.subject);
	const fam = await ensureFamily(p.key, p.responseRequired);
	let header: string[] = [];
	let rows: string[][] = [];
	const html = m.bodyHtml ? tableFromHtml(m.bodyHtml) : null;
	if (html && html.rows.length) {
		header = html.header;
		rows = html.rows;
		if (fam.columns.length !== header.length && header.every((h) => h)) await setFamilyColumns(fam.key, header, identifyingColumnFor(header, rules));
	} else {
		rows = tableFromText(m.bodyText).rows;
		header = fam.columns;
	}
	const entityIdx = fam.entity_column ? (html?.header.length ? html.header : fam.columns).findIndex((h) => h === fam.entity_column) : -1;
	const day = localDay(m.sentAt, tz);
	const team = p.team;
	const division = p.division;
	if (rows.length) {
		const cells = rows.map((r) => {
			const o: Record<string, string> = {};
			r.forEach((v, i) => { if (v !== '' && v !== '-') o[header[i] || `Column ${i + 1}`] = v; });
			return o;
		});
		const keys = rows.map((r) => {
			const v = entityIdx >= 0 ? (r[entityIdx] || '').trim() : '';
			return v && v !== '-' && !isIgnoredKey(v, rules) ? v.slice(0, 120) : null;
		});
		const dims = cells.map((x) => dimensionsOf(x, rules));
		await c.query(
			`insert into report_rows (message_id, family_key, sent_at, day, entity_key, team, division, cells, person, truck, trailer, driver, customer, location)
			 select $1, $2, $3, $4::date, k, $5, $6, cell, coalesce($9, pe), tr, tl, dr, cu, lo
			 from unnest($7::text[], $8::jsonb[], $10::text[], $11::text[], $12::text[], $13::text[], $14::text[], $15::text[]) as t(k, cell, pe, tr, tl, dr, cu, lo)`,
			[id, fam.key, m.sentAt, day, team, division, keys, cells.map((x) => JSON.stringify(x)), p.person,
				dims.map((d) => d.person), dims.map((d) => d.truck), dims.map((d) => d.trailer), dims.map((d) => d.driver), dims.map((d) => d.customer), dims.map((d) => d.location)],
		);
	}
	const bodyHash = createHash('sha1').update(`${fam.key}|${(m.bodyText || '').replace(/\s+/g, ' ').trim()}`).digest('hex');
	const err = errorInfo(m.subject, m.bodyText);
	await c.query(`update messages set family_key=$2, team=$3, division=$4, person=$5, subject_count=$6, row_count=$7, body_hash=$8, ai_status=$9,
		alert_level=$10, threshold=$11, subject_value=$12, error_type=$13, error_text=$14 where id=$1`,
		[id, fam.key, team, division, p.person, p.count, rows.length, bodyHash, fam.ai_read && fam.enabled ? 'pending' : 'skipped',
			alertLevel(m.subject), thresholdOf(m.subject), subjectValue(m.subject), err?.type || null, err?.text || null]);
	// who receives this report (kept for good, for recipient load and list clean-up)
	const recips = [...new Set([...m.to, ...m.cc].map((a) => normAddr(a.address)).filter(Boolean))];
	if (recips.length) {
		await c.query(`insert into recipient_daily (day, address, family_key, emails) select $1::date, a, $2, 1 from unnest($3::text[]) a
			on conflict (day, address, family_key) do update set emails = recipient_daily.emails + 1`, [day, fam.key, recips]);
	}
	return rows.length;
}

async function storeConversation(c: pg.PoolClient, id: number, mailboxId: number, m: InMessage, internal: string[]) {
	const key = m.conversationId ? `c:${m.conversationId}` : `s:${mailboxId}:${threadSubject(m.subject)}`;
	const people = [m.from, ...m.to, ...m.cc].map((a) => normAddr(a.address)).filter(Boolean);
	const external = people.find((a) => !internal.some((d) => a.endsWith(`@${d}`))) || null;
	const t = await c.query(
		`insert into threads (thread_key, mailbox_id, subject, first_at, last_at, message_count, participants, external_party, needs_analysis)
		 values ($1,$2,$3,$4,$4,1,$5,$6,true)
		 on conflict (thread_key) do update set
			first_at=least(threads.first_at, excluded.first_at), last_at=greatest(threads.last_at, excluded.last_at),
			message_count=threads.message_count+1, needs_analysis=true,
			participants=(select array(select distinct unnest(threads.participants || excluded.participants))),
			external_party=coalesce(threads.external_party, excluded.external_party),
			subject=case when excluded.first_at < threads.first_at then excluded.subject else threads.subject end
		 returning id`,
		[key, mailboxId, m.subject || '(no subject)', m.sentAt, [...new Set(people)].slice(0, 40), external],
	);
	await c.query('update messages set thread_id=$2 where id=$1', [id, t.rows[0].id]);
}

/** Bounces, out-of-office replies and people's replies to report emails (Health → Mail delivery, Accountability → Responses). */
async function storeMailEvent(c: pg.PoolClient, id: number, m: InMessage, fromAddr: string) {
	const ev = mailEventOf(m.subject, m.bodyText);
	if (!ev) return;
	const p = parseSubject(ev.inner);
	const fam = (await families()).get(p.key);
	const addresses = ev.kind === 'bounce' ? ev.addresses : [fromAddr];
	if (ev.kind === 'reply' && !fam) return; // a reply to something other than a report
	for (const a of addresses) {
		await c.query(`insert into mail_events (kind, address, family_key, person, subject, at, message_id) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`,
			[ev.kind, a, fam?.key || null, p.person, (m.subject || '').slice(0, 300), m.sentAt, id]);
	}
}

/** The calendar day of a moment in the organisation's time zone ("2026-06-28"). */
export function localDay(d: Date, tz: string): string {
	return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

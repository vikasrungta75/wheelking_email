/** First-run data: report catalogue, Knowledge & Skills documents, mailboxes from .env, the first administrator. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { q, one } from './db';
import { resetFamilies } from './analysis/families';
import { reapplyDimensions } from './rules';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function seedFamilies(overwrite = false) {
	const list = JSON.parse(fs.readFileSync(path.join(here, 'seed', 'report-families.json'), 'utf8'));
	for (const f of list) {
		await q(`insert into report_families (key, name, category, kind, action_required, entity_column, columns, description, alert, source)
			values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'seed')
			on conflict (key) do ${overwrite ? `update set name=excluded.name, category=excluded.category, kind=excluded.kind, action_required=excluded.action_required, entity_column=excluded.entity_column, columns=excluded.columns, description=excluded.description, alert=excluded.alert` : 'nothing'}`,
			[f.key, f.name, f.category, f.kind, f.action_required, f.entity_column, JSON.stringify(f.columns), f.description, !!f.alert]);
	}
	resetFamilies();
	return list.length;
}

function parseDoc(text: string) {
	const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
	if (!m) throw new Error('bad seed document');
	const meta: Record<string, string> = {};
	for (const line of m[1].split('\n')) {
		const i = line.indexOf(':');
		if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
	}
	return { slug: meta.slug, kind: meta.kind, title: meta.title, used_for: meta.used_for.split(',').map((s) => s.trim()), body: m[2].trim() };
}

/**
 * Documents in seed/kb, replaced by any document with the same slug in seed/kb-private: Wheel King's own
 * details (people, customers, volumes) kept out of the repository and copied onto the server at install.
 */
export async function seedKnowledge(overwrite = false) {
	const docs = new Map<string, ReturnType<typeof parseDoc>>();
	for (const sub of ['kb', 'kb-private']) {
		const dir = path.join(here, 'seed', sub);
		if (!fs.existsSync(dir)) continue;
		for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort()) {
			const d = parseDoc(fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n'));
			docs.set(d.slug, d);
		}
	}
	for (const d of docs.values()) {
		const cur = await one('select id from kb_docs where slug=$1', [d.slug]);
		if (cur && !overwrite) continue;
		if (cur) await q('update kb_docs set kind=$2, title=$3, body=$4, used_for=$5, updated_at=now(), updated_by=$6 where slug=$1', [d.slug, d.kind, d.title, d.body, d.used_for, 'seed']);
		else await q('insert into kb_docs (slug, kind, title, body, used_for, updated_by) values ($1,$2,$3,$4,$5,$6)', [d.slug, d.kind, d.title, d.body, d.used_for, 'seed']);
	}
}

export async function seedAll() {
	await seedFamilies();
	await seedKnowledge();
	// report lines stored before the dimension columns existed get their truck, driver, customer … filled in once
	if (!(await one("select 1 from settings where key='dims_applied'"))) {
		const n = await reapplyDimensions();
		await q(`insert into settings (key, value) values ('dims_applied', $1) on conflict (key) do nothing`, [JSON.stringify({ rows: n, at: new Date().toISOString() })]);
	}
	for (const a of (process.env.MAILBOXES || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
		await q('insert into mailboxes (address) values ($1) on conflict do nothing', [a]);
	}
	const users = await one<{ n: number }>('select count(*)::int n from users');
	if (!users?.n && process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
		await q("insert into users (email, name, password_hash, role) values ($1,$2,$3,'admin')", [
			process.env.ADMIN_EMAIL.toLowerCase(), process.env.ADMIN_NAME || 'Administrator', await bcrypt.hash(process.env.ADMIN_PASSWORD, 10)]);
		console.log(`[seed] administrator ${process.env.ADMIN_EMAIL} created`);
	}
}

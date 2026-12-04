/**
 * Knowledge & Skills: markdown documents the AI follows. Skills say how to do a job (analyse a conversation,
 * write the daily briefing, name a new report); knowledge holds facts (company, glossary, topics, customers).
 * Each document says what it is used for: threads (conversations), digest (daily briefing), reports (naming a new
 * kind of report), reading (reading every report email), health (department health reports). Every save keeps the previous version.
 */
import { q, one } from '../db';

export type KbPurpose = 'threads' | 'digest' | 'reports' | 'reading' | 'health';

export interface KbDoc { id: number; slug: string; kind: 'skill' | 'knowledge'; title: string; body: string; used_for: string[]; enabled: boolean; updated_at: string; updated_by: string | null }

export async function listDocs(): Promise<KbDoc[]> {
	return q<KbDoc>('select * from kb_docs order by kind desc, slug');
}

/** The instructions for one job: the skills first, then the knowledge, for that purpose. */
export async function contextFor(purpose: KbPurpose, maxChars = 24_000): Promise<string> {
	// Reading report emails also uses the knowledge written for naming reports
	const docs = await q<KbDoc>(`select * from kb_docs where enabled and ($1 = any(used_for) or ($1 = 'reading' and kind = 'knowledge' and 'reports' = any(used_for)))
		order by kind desc, slug`, [purpose]);
	let out = '';
	for (const d of docs) {
		const block = `\n\n## ${d.kind === 'skill' ? 'Skill' : 'Knowledge'}: ${d.title}\n${d.body.trim()}`;
		if (out.length + block.length > maxChars) continue; // too long to fit: the next, shorter documents may still fit
		out += block;
	}
	return out.trim();
}

export async function saveDoc(id: number | null, d: Partial<KbDoc>, by: string): Promise<KbDoc> {
	if (id) {
		const cur = await one<KbDoc>('select * from kb_docs where id=$1', [id]);
		if (!cur) throw new Error('Not found');
		if (d.body !== undefined && d.body !== cur.body) await q('insert into kb_versions (doc_id, body, created_by) values ($1,$2,$3)', [id, cur.body, cur.updated_by]);
		return (await one<KbDoc>(`update kb_docs set title=coalesce($2,title), body=coalesce($3,body), used_for=coalesce($4,used_for), enabled=coalesce($5,enabled), kind=coalesce($6,kind), updated_at=now(), updated_by=$7 where id=$1 returning *`,
			[id, d.title ?? null, d.body ?? null, d.used_for ?? null, d.enabled ?? null, d.kind ?? null, by]))!;
	}
	const slug = (d.slug || d.title || 'doc').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'doc';
	return (await one<KbDoc>(`insert into kb_docs (slug, kind, title, body, used_for, enabled, updated_by) values ($1,$2,$3,$4,$5,true,$6) returning *`,
		[`${slug}-${Date.now().toString(36).slice(-4)}`, d.kind || 'knowledge', d.title || 'Untitled', d.body || '', d.used_for || ['threads', 'digest'], by]))!;
}

/** Topic keys listed in the "topics" knowledge document (lines like "- `late_delivery`: …"). */
export async function topicKeys(): Promise<string[]> {
	const d = await one<KbDoc>("select * from kb_docs where slug='topics'");
	const keys = [...(d?.body || '').matchAll(/^\s*-\s*`?([a-z][a-z0-9_]*)`?\s*:/gm)].map((m) => m[1]);
	return keys.length ? keys : ['other'];
}

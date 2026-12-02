/** New kinds of report email: the AI names them, puts them in a group and picks the identifying column. */
import { q } from '../db';
import { getSettings } from '../settings';
import { aiJson, AiPaused } from '../ai/llm';
import { contextFor } from '../kb/kb';
import { CATEGORIES } from './categories';
import { resetFamilies, refreshEntityKeys } from './families';

export async function describeNewFamilies(max = 3) {
	const s = await getSettings();
	if (s.ai.provider === 'rules' || !s.ai.describeNewReports) return 0;
	const fams = await q<any>("select key, columns from report_families where source='auto' order by created_at limit $1", [max]);
	let n = 0;
	for (const f of fams) {
		const sample = await q<any>('select subject, body_text from messages where family_key=$1 order by sent_at desc limit 2', [f.key]);
		if (!sample.length) continue;
		try {
			const r = await aiJson<any>({
				purpose: 'report-naming',
				system: `You catalogue the automated report emails of ${s.general.orgName}.\n\n${await contextFor('reports')}`,
				prompt: `Subject pattern: ${f.key}\nColumns: ${(f.columns || []).join(' | ') || '(unknown)'}\n\n${sample.map((m) => `Sample subject: ${m.subject}\n${m.body_text.slice(0, 2500)}`).join('\n\n')}`,
				schema: { type: 'object', properties: { name: { type: 'string' }, category: { type: 'string', enum: CATEGORIES.map((c) => c.key) }, kind: { type: 'string', enum: ['exception', 'kpi', 'notice'] }, entity_column: { type: 'string' }, description: { type: 'string' } }, required: ['name', 'category', 'kind', 'entity_column', 'description'] },
				maxTokens: 600,
			});
			const d = r.data;
			await q("update report_families set name=$2, category=$3, kind=$4, entity_column=nullif($5,''), description=$6, source='ai' where key=$1", [f.key, String(d.name).slice(0, 120), d.category, d.kind, d.entity_column || '', String(d.description).slice(0, 600)]);
			await refreshEntityKeys(f.key);
			n++;
		} catch (e: any) {
			if (e instanceof AiPaused) break;
			console.error('[describe]', f.key, e.message);
			await q("update report_families set source='auto-failed' where key=$1", [f.key]);
		}
	}
	if (n) resetFamilies();
	return n;
}

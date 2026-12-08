/**
 * Knowledge base (§11): entity masters with approval of proposed entities, glossary and SOPs, few-shot set,
 * golden cases, versioned prompts with test / evaluate / publish / roll back, the corrections queue, and
 * the hallucination metrics.
 */
import { q, one, tx } from '../db';
import { audit } from '../audit';
import { normaliseVehicle } from '../vehicles';
import { anonymise } from '../mail/text';
import { saveVersion, resetMasters, normName } from '../kb/entities';
import { livePrompt, renderSystem } from '../pipeline/prompts';
import { analyseEmail } from '../pipeline/run';
import { getSettings } from '../settings';
import { currentWindow } from '../time';
import { evaluate, goldenCases } from '../quality/eval';
import { qualityMetrics, metricBreaches } from '../quality/metrics';
import { readCsvText } from '../csvText';
import { route, page, HttpError } from './router';

type Kind = 'customers' | 'vehicles' | 'parties';
const COLS: Record<Kind, { name: string; fields: string[] }> = {
	customers: { name: 'name', fields: ['name', 'aliases', 'email_domains', 'key_account', 'status'] },
	vehicles: { name: 'registration', fields: ['registration', 'aliases', 'ownership', 'status'] },
	parties: { name: 'name', fields: ['name', 'type', 'aliases', 'emails', 'department_id', 'status'] },
};
const kindOf = (k: string): Kind => { if (!(k in COLS)) throw new HttpError(404, 'Unknown master'); return k as Kind; };
const arr = (v: any) => (Array.isArray(v) ? v : String(v || '').split(/[;|,]/)).map((x: string) => String(x).trim()).filter(Boolean);

function clean(kind: Kind, b: any) {
	const o: any = {};
	if (kind === 'customers') { o.name = String(b.name || '').trim(); o.aliases = arr(b.aliases); o.email_domains = arr(b.email_domains).map((d: string) => d.toLowerCase().replace(/^@/, '')); o.key_account = b.key_account === true || b.key_account === 'true' || b.key_account === 'yes'; }
	if (kind === 'vehicles') { o.registration = normaliseVehicle(b.registration); o.aliases = arr(b.aliases).map(normaliseVehicle); o.ownership = ['owned', 'market'].includes(b.ownership) ? b.ownership : 'unknown'; }
	if (kind === 'parties') { o.name = String(b.name || '').trim(); o.type = ['employee', 'driver', 'vendor', 'department'].includes(b.type) ? b.type : 'employee'; o.aliases = arr(b.aliases); o.emails = arr(b.emails).map((e: string) => e.toLowerCase()); o.department_id = b.department_id ? Number(b.department_id) : null; }
	if (!o[COLS[kind].name]) throw new HttpError(400, `${COLS[kind].name} is required`);
	return o;
}

route('GET', '/api/kb/:kind', { summary: 'List a master (customers, vehicles, parties) with filters', tag: 'Knowledge base', query: ['status', 'q', 'page', 'pageSize'] }, async (c) => {
	const kind = kindOf(c.params.kind);
	const pg = page(c.url, 500);
	const params: unknown[] = [c.url.searchParams.get('status') || 'approved'];
	let where = 'status = $1 and merged_into is null';
	if (c.url.searchParams.get('q')) { params.push(`%${c.url.searchParams.get('q')}%`); where += ` and (${COLS[kind].name} ilike $2 or array_to_string(aliases, ' ') ilike $2)`; }
	const total = (await one<{ n: number }>(`select count(*)::int n from ${kind} where ${where}`, params))!.n;
	const items = await q<any>(`select * from ${kind} where ${where} order by ${c.url.searchParams.get('status') === 'proposed' ? 'seen_count desc,' : ''} ${COLS[kind].name} limit ${pg.pageSize} offset ${pg.offset}`, params);
	return { items, total, page: pg.page, pageSize: pg.pageSize };
});

route('POST', '/api/kb/:kind', { summary: 'Add or edit a master record (approved)', tag: 'Knowledge base', access: 'admin' }, async (c) => {
	const kind = kindOf(c.params.kind);
	const b = await c.body();
	const o = clean(kind, b);
	const f = Object.keys(o);
	const before = b.id ? await one(`select * from ${kind} where id=$1`, [b.id]) : null;
	const row = b.id
		? await one<any>(`update ${kind} set ${f.map((k, i) => `${k}=$${i + 2}`).join(', ')}, status='approved', updated_at=now(), updated_by=$${f.length + 2} where id=$1 returning *`, [b.id, ...f.map((k) => o[k]), c.user.email])
		: await one<any>(`insert into ${kind} (${f.join(', ')}, status, source, updated_by) values (${f.map((_, i) => `$${i + 1}`).join(', ')}, 'approved', 'admin', $${f.length + 1}) returning *`, [...f.map((k) => o[k]), c.user.email]);
	await saveVersion(kind, row.id, row, c.user.email, b.id ? 'edit' : 'create');
	resetMasters();
	await audit(c.user.email, `kb.${kind}.${b.id ? 'edit' : 'add'}`, { entity: kind, entityId: row.id, before, after: row, ip: c.ip });
	return row;
});

route('POST', '/api/kb/:kind/:id/decide', { summary: 'Approve, reject, or merge a proposed entity into an existing one (the name becomes an alias)', tag: 'Knowledge base', access: 'admin' }, async (c) => {
	const kind = kindOf(c.params.kind);
	const b = await c.body();
	const rec = await one<any>(`select * from ${kind} where id=$1`, [c.params.id]);
	if (!rec) throw new HttpError(404, 'Not found');
	const nameCol = COLS[kind].name;
	if (b.action === 'approve') await q(`update ${kind} set status='approved', updated_at=now(), updated_by=$2 where id=$1`, [rec.id, c.user.email]);
	else if (b.action === 'reject') await q(`update ${kind} set status='rejected', updated_at=now(), updated_by=$2 where id=$1`, [rec.id, c.user.email]);
	else if (b.action === 'merge') {
		const into = await one<any>(`select * from ${kind} where id=$1 and status='approved'`, [b.into]);
		if (!into) throw new HttpError(400, 'Choose an approved record to merge into');
		await tx(async (cl) => {
			await cl.query(`update ${kind} set aliases = (select array(select distinct unnest(aliases || $2::text[]))) where id=$1`, [into.id, [rec[nameCol], ...rec.aliases]]);
			await cl.query(`update ${kind} set status='rejected', merged_into=$2, updated_by=$3, updated_at=now() where id=$1`, [rec.id, into.id, c.user.email]);
			// issues that named the merged entity now point at the master record
			if (kind === 'customers') await cl.query('update issues set customer_id=$1, customer_verified=true where customer_id is null and lower(customer_raw)=lower($2)', [into.id, rec.name]);
			if (kind === 'parties') await cl.query('update issues set party_id=$1, party_verified=true where party_id is null and lower(party_raw)=lower($2)', [into.id, rec.name]);
		});
		await saveVersion(kind, into.id, await one(`select * from ${kind} where id=$1`, [into.id]), c.user.email, `merged ${rec[nameCol]}`);
	} else throw new HttpError(400, 'Action must be approve, reject or merge');
	if (b.action === 'approve') {
		// issues that named this entity become verified
		if (kind === 'customers') await q('update issues set customer_id=$1, customer_verified=true where customer_id is null and lower(customer_raw)=lower($2)', [rec.id, rec.name]);
		if (kind === 'parties') await q('update issues set party_id=$1, party_verified=true where party_id is null and lower(party_raw)=lower($2)', [rec.id, rec.name]);
		if (kind === 'vehicles') await q(`update issues set vehicles = (select jsonb_agg(case when v->>'reg' = $2 then jsonb_build_object('reg', $2, 'vehicle_id', $1, 'verified', true) else v end) from jsonb_array_elements(vehicles) v) where vehicles @> jsonb_build_array(jsonb_build_object('reg', $2::text))`, [rec.id, rec.registration]);
	}
	await q(`update issues set needs_entity_confirmation = (customer_raw is not null and not customer_verified) or (party_raw is not null and not party_verified) or exists (select 1 from jsonb_array_elements(vehicles) v where not (v->>'verified')::boolean) where needs_entity_confirmation`);
	resetMasters();
	await saveVersion(kind, rec.id, { ...rec, decision: b.action, into: b.into }, c.user.email, b.action);
	await audit(c.user.email, `kb.${kind}.${b.action}`, { entity: kind, entityId: rec.id, before: rec, after: { action: b.action, into: b.into }, ip: c.ip });
	return { ok: true };
});

route('POST', '/api/kb/:kind/import', { summary: 'CSV upload of a master (header row: name/registration, aliases, …; lists separated by ;)', tag: 'Knowledge base', access: 'admin' }, async (c) => {
	const kind = kindOf(c.params.kind);
	const text = await c.req.text();
	const rows = readCsvText(text);
	let added = 0, updated = 0;
	const errors: string[] = [];
	for (const [n, r] of rows.entries()) {
		try {
			const o = clean(kind, r);
			const nameCol = COLS[kind].name;
			const existing = kind === 'vehicles' ? await one<any>('select id from vehicles where registration=$1', [o.registration])
				: (await q<any>(`select id, ${nameCol} n from ${kind}`)).find((x) => normName(x.n) === normName(o[nameCol]));
			const f = Object.keys(o);
			if (existing) { await q(`update ${kind} set ${f.map((k, i) => `${k}=$${i + 2}`).join(', ')}, status='approved', updated_at=now(), updated_by=$${f.length + 2} where id=$1`, [existing.id, ...f.map((k) => o[k]), c.user.email]); updated++; }
			else { await q(`insert into ${kind} (${f.join(', ')}, status, source, updated_by) values (${f.map((_, i) => `$${i + 1}`).join(', ')}, 'approved', 'csv', $${f.length + 1})`, [...f.map((k) => o[k]), c.user.email]); added++; }
		} catch (e: any) { errors.push(`row ${n + 2}: ${e.message}`); }
	}
	resetMasters();
	await audit(c.user.email, `kb.${kind}.import`, { entity: kind, after: { added, updated, errors: errors.length }, ip: c.ip });
	return { added, updated, errors: errors.slice(0, 50) };
});

route('GET', '/api/kb-versions/:type/:id', { summary: 'Version history of a knowledge-base object', tag: 'Knowledge base' }, async (c) =>
	q<any>('select version, data, note, changed_by, changed_at from kb_versions where object_type=$1 and object_id=$2 order by version desc limit 50', [c.params.type, c.params.id]));

// ── Glossary, SOPs, category definitions ─────────────────────────────────────
route('GET', '/api/kb-entries', { summary: 'Glossary, service standards and category definitions', tag: 'Knowledge base' }, async () => q<any>('select * from kb_entries order by kind, title'));
route('POST', '/api/kb-entries', { summary: 'Add or edit a glossary term / SOP (versioned)', tag: 'Knowledge base', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!['glossary', 'sop', 'category_definition'].includes(b.kind) || !String(b.title || '').trim()) throw new HttpError(400, 'Kind and title required');
	const before = b.id ? await one('select * from kb_entries where id=$1', [b.id]) : null;
	const row = b.id
		? await one<any>('update kb_entries set kind=$2, title=$3, body=$4, active=coalesce($5,active), version=version+1, updated_at=now(), updated_by=$6 where id=$1 returning *', [b.id, b.kind, b.title.trim(), b.body || '', b.active ?? null, c.user.email])
		: await one<any>('insert into kb_entries (kind, title, body, updated_by) values ($1,$2,$3,$4) returning *', [b.kind, b.title.trim(), b.body || '', c.user.email]);
	await saveVersion('kb_entry', row.id, row, c.user.email, b.note || '');
	await audit(c.user.email, b.id ? 'kb.entry.edit' : 'kb.entry.add', { entity: 'kb_entry', entityId: row.id, before, after: row, ip: c.ip });
	return row;
});

// ── Few-shot examples and golden cases ──────────────────────────────────────
route('GET', '/api/few-shot', { summary: 'Few-shot examples', tag: 'Knowledge base' }, async () => q<any>('select * from few_shot_examples order by active desc, id'));
route('POST', '/api/few-shot', { summary: 'Add or edit a few-shot example (versioned)', tag: 'Knowledge base', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!['positive', 'negative', 'working'].includes(b.label) || !b.email?.body || !b.expected) throw new HttpError(400, 'Label, email body and expected output are required');
	const before = b.id ? await one('select * from few_shot_examples where id=$1', [b.id]) : null;
	const row = b.id
		? await one<any>('update few_shot_examples set label=$2, title=$3, email=$4, expected=$5, note=$6, active=coalesce($7,active) where id=$1 returning *', [b.id, b.label, b.title || '', b.email, b.expected, b.note || '', b.active ?? null])
		: await one<any>('insert into few_shot_examples (label, title, email, expected, note, source, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning *', [b.label, b.title || '', b.email, b.expected, b.note || '', b.source || 'admin', c.user.email]);
	await saveVersion('few_shot', row.id, row, c.user.email);
	await audit(c.user.email, b.id ? 'kb.fewshot.edit' : 'kb.fewshot.add', { entity: 'few_shot', entityId: row.id, before, after: row, ip: c.ip });
	return row;
});
route('GET', '/api/golden', { summary: 'Golden evaluation cases', tag: 'Quality', access: 'admin' }, async () => q<any>('select * from golden_cases order by id'));
route('POST', '/api/golden', { summary: 'Add or edit a golden case', tag: 'Quality', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!b.name || !b.email?.body || !b.expected) throw new HttpError(400, 'Name, email body and expected output are required');
	const row = b.id
		? await one<any>('update golden_cases set name=$2, email=$3, expected=$4, active=coalesce($5,active) where id=$1 returning *', [b.id, b.name, b.email, b.expected, b.active ?? null])
		: await one<any>('insert into golden_cases (name, email, expected, source) values ($1,$2,$3,$4) returning *', [b.name, b.email, b.expected, b.source || 'admin']);
	await audit(c.user.email, b.id ? 'golden.edit' : 'golden.add', { entity: 'golden_case', entityId: row.id, after: row, ip: c.ip });
	return row;
});

// ── Prompts ─────────────────────────────────────────────────────────────────
route('GET', '/api/prompts', { summary: 'Prompt versions (extractor and critic) with evaluation results', tag: 'Prompts', access: 'admin' }, async () =>
	q<any>('select id, name, version, body, status, note, eval, created_by, created_at, published_at from prompt_versions order by name, version desc'));
route('POST', '/api/prompts', { summary: 'Save a new draft version', tag: 'Prompts', access: 'admin' }, async (c) => {
	const b = await c.body();
	if (!['extractor', 'critic'].includes(b.name) || !String(b.body || '').trim()) throw new HttpError(400, 'Name and text required');
	const v = (await one<{ v: number }>('select coalesce(max(version),0)+1 v from prompt_versions where name=$1', [b.name]))!.v;
	const row = await one<any>("insert into prompt_versions (name, version, body, status, note, created_by) values ($1,$2,$3,'draft',$4,$5) returning *", [b.name, v, b.body, b.note || '', c.user.email]);
	await audit(c.user.email, 'prompt.draft', { entity: 'prompt', entityId: `${b.name} v${v}`, after: { note: b.note }, ip: c.ip });
	return row;
});
route('POST', '/api/prompts/:id/publish', { summary: 'Publish a version (also used to roll back to an older one)', tag: 'Prompts', access: 'admin' }, async (c) => {
	const p = await one<any>('select * from prompt_versions where id=$1', [c.params.id]);
	if (!p) throw new HttpError(404, 'Not found');
	const prev = await one<any>("select id, version from prompt_versions where name=$1 and status='live'", [p.name]);
	await tx(async (cl) => {
		await cl.query("update prompt_versions set status='archived' where name=$1 and status='live'", [p.name]);
		await cl.query("update prompt_versions set status='live', published_at=now() where id=$1", [p.id]);
	});
	await audit(c.user.email, 'prompt.publish', { entity: 'prompt', entityId: `${p.name} v${p.version}`, before: prev ? { live: prev.version } : null, after: { live: p.version }, ip: c.ip });
	return { ok: true };
});
route('POST', '/api/prompts/test', { summary: 'Test a prompt version against a sample email (nothing is stored)', tag: 'Prompts', access: 'admin' }, async (c) => {
	const b = await c.body();
	const p = b.promptId ? await one<any>('select * from prompt_versions where id=$1', [b.promptId]) : null;
	const s = await getSettings();
	const w = currentWindow(s.general.timezone, s.analysis.windowDays);
	const mb = { id: 0, address: b.mailbox || 'test@example.com' };
	const m = { graphId: 'test', internetMessageId: null, conversationId: null, receivedAt: new Date(), sentAt: new Date(), from: b.from || 'customer@example.com', fromName: '', to: [], cc: [], subject: b.subject || '', body: b.body || '', webLink: null, folder: 'inbox' };
	if (!m.body.trim()) throw new HttpError(400, 'Paste an email body');
	// the chosen extractor version is used for this call only; nothing is stored
	const live = await livePrompt('extractor');
	const out = await analyseEmail(0, m as any, mb, null, w, {}, false, true, p?.name === 'extractor' ? p.body : undefined);
	return { prompt: p?.name === 'extractor' ? `extractor v${p.version}` : `extractor v${live.version} (live)`, extraction: (out as any).extraction, verdicts: (out as any).verdicts };
});

let evalJob: { running: boolean; promptId: number | null; done: number; total: number; error?: string } = { running: false, promptId: null, done: 0, total: 0 };
route('POST', '/api/prompts/:id/eval', { summary: 'Evaluate a prompt version on the golden set (runs in the background)', tag: 'Prompts', access: 'admin' }, async (c) => {
	if (evalJob.running) throw new HttpError(409, 'An evaluation is already running');
	const p = await one<any>("select * from prompt_versions where id=$1 and name='extractor'", [c.params.id]);
	if (!p) throw new HttpError(400, 'Choose an extractor version');
	const cases = await goldenCases();
	evalJob = { running: true, promptId: p.id, done: 0, total: cases.length };
	await audit(c.user.email, 'prompt.eval', { entity: 'prompt', entityId: `${p.name} v${p.version}`, ip: c.ip });
	(async () => {
		try {
			const r = await evaluate(p.body, cases, (d) => { evalJob.done = d; });
			await q('update prompt_versions set eval=$2 where id=$1', [p.id, JSON.stringify({ ...r, promptVersion: p.version })]);
		} catch (e: any) { evalJob.error = e.message; }
		evalJob.running = false;
	})();
	return evalJob;
});
route('GET', '/api/prompts/eval-status', { summary: 'Progress of the running evaluation', tag: 'Prompts', access: 'admin' }, async () => evalJob);
route('GET', '/api/prompts/preview/:name', { summary: 'The live prompt with placeholders filled in', tag: 'Prompts', access: 'admin' }, async (c) => ({ text: await renderSystem((await livePrompt(c.params.name as any)).body) }));

// ── Corrections and quality ─────────────────────────────────────────────────
route('GET', '/api/corrections', { summary: 'Corrections queue (false positives, wrong category / criticality / entity / department, merges)', tag: 'Quality', access: 'admin', query: ['status', 'kind', 'page', 'pageSize'] }, async (c) => {
	const pg = page(c.url);
	const params: unknown[] = [c.url.searchParams.get('status') || 'new'];
	let where = 'k.triage_status = $1';
	if (c.url.searchParams.get('kind')) { params.push(c.url.searchParams.get('kind')); where += ` and k.kind = $${params.length}`; }
	const total = (await one<{ n: number }>(`select count(*)::int n from corrections k where ${where}`, params))!.n;
	const items = await q<any>(`select k.*, i.title, i.summary, i.evidence_quote, i.criticality, c.name category, coalesce(cu.name, i.customer_raw) customer, i.origin_email_id,
		(select p.subject from processed_emails p where p.id=i.origin_email_id) subject, (select t.body from thread_cache t where t.email_id=i.origin_email_id) cached_body
		from corrections k left join issues i on i.id=k.issue_id left join categories c on c.id=i.category_id left join customers cu on cu.id=i.customer_id
		where ${where} order by k.id desc limit ${pg.pageSize} offset ${pg.offset}`, params);
	return { items: items.map((x) => ({ ...x, anonymised_body: x.cached_body ? anonymise(x.cached_body) : null, cached_body: undefined })), total, page: pg.page, pageSize: pg.pageSize };
});

route('POST', '/api/corrections/:id/triage', { summary: 'Turn a correction into a durable change (alias, glossary, few-shot, golden case) or ignore it', tag: 'Quality', access: 'admin' }, async (c) => {
	const k = await one<any>('select * from corrections where id=$1', [c.params.id]);
	if (!k) throw new HttpError(404, 'Not found');
	const b = await c.body();
	const actions: string[] = [];
	if (b.alias && b.alias.kind && b.alias.id && b.alias.value) {
		const table = kindOf(b.alias.kind);
		const v = table === 'vehicles' ? normaliseVehicle(b.alias.value) : String(b.alias.value).trim();
		await q(`update ${table} set aliases = (select array(select distinct unnest(aliases || array[$2::text]))), updated_at=now(), updated_by=$3 where id=$1`, [b.alias.id, v, c.user.email]);
		await saveVersion(table, b.alias.id, await one(`select * from ${table} where id=$1`, [b.alias.id]), c.user.email, `alias from correction ${k.id}`);
		resetMasters();
		actions.push(`alias "${v}" added`);
	}
	if (b.glossary?.title) {
		const row = await one<any>("insert into kb_entries (kind, title, body, updated_by) values ('glossary',$1,$2,$3) returning id", [b.glossary.title, b.glossary.body || '', c.user.email]);
		await saveVersion('kb_entry', row.id, b.glossary, c.user.email, `from correction ${k.id}`);
		actions.push(`glossary "${b.glossary.title}" added`);
	}
	if (b.fewShot?.email?.body && b.fewShot.expected) {
		const row = await one<any>("insert into few_shot_examples (label, title, email, expected, note, source, created_by) values ($1,$2,$3,$4,$5,'correction',$6) returning id",
			[b.fewShot.label || 'negative', b.fewShot.title || `Correction ${k.id}`, b.fewShot.email, b.fewShot.expected, `From correction ${k.id} (${k.kind})`, c.user.email]);
		actions.push(`few-shot example ${row.id} added`);
	}
	if (b.golden?.email?.body && b.golden.expected) {
		const row = await one<any>("insert into golden_cases (name, email, expected, source) values ($1,$2,$3,'correction') returning id", [b.golden.name || `Correction ${k.id}`, b.golden.email, b.golden.expected]);
		actions.push(`golden case ${row.id} added`);
	}
	const status = b.ignore ? 'ignored' : 'applied';
	await q('update corrections set triage_status=$2, triage_action=$3, triaged_by=$4, triaged_at=now() where id=$1', [k.id, status, [...actions, b.note || ''].filter(Boolean).join('; ') || (b.ignore ? 'ignored' : 'reviewed'), c.user.email]);
	await audit(c.user.email, 'correction.triage', { entity: 'correction', entityId: k.id, after: { status, actions }, ip: c.ip });
	return { ok: true, actions };
});

route('GET', '/api/quality/metrics', { summary: 'Hallucination and accuracy health over 7 and 30 days', tag: 'Quality', access: 'admin' }, async () => {
	const m7 = await qualityMetrics(7);
	const m30 = await qualityMetrics(30);
	const s = await getSettings();
	return { d7: m7, d30: m30, breaches7: await metricBreaches(m7), thresholds: s.grounding.metricThresholds, alerts: await q<any>("select created_at, error from alerts where kind='metric' order by id desc limit 20") };
});

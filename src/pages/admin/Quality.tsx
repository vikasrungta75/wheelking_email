import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../../api';
import { Card, Title, Tabs, Loading, ErrorBox, Empty, Pager } from '../../components/ui';
import { dt, pct } from '../../lib/format';

const KIND: Record<string, string> = { false_positive: 'False positive', wrong_category: 'Wrong category', wrong_criticality: 'Wrong criticality', wrong_entity: 'Wrong entity', wrong_department: 'Wrong department', duplicate_merge: 'Duplicate merged', review_rejected: 'Rejected in review', review_approved: 'Approved in review' };

const fmt = (o: any) => Object.entries(o || {}).map(([key, v]) => `${key.replace(/_/g, ' ')}: ${v && typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(', ') || '—';

export default function Quality({ embedded }: { embedded?: boolean }) {
	const [tab, setTab] = useState<'queue' | 'metrics' | 'golden'>('queue');
	return (
		<div className={embedded ? 'subpage' : 'page'}>
			{!embedded && <Title small kw="Quality" rest="and corrections" sub="Internal product quality, not a client report. Every user correction lands here as a labelled example; triage turns it into a durable change." />}
			<Tabs value={tab} onChange={setTab} tabs={[{ key: 'queue', label: 'Corrections queue' }, { key: 'metrics', label: 'Hallucination and accuracy health' }, { key: 'golden', label: 'Golden set' }]} />
			{tab === 'queue' && <Queue />}
			{tab === 'metrics' && <Metrics />}
			{tab === 'golden' && <Golden />}
		</div>
	);
}

function Queue() {
	const qc = useQueryClient();
	const [status, setStatus] = useState('new');
	const [page, setPage] = useState(1);
	const [open, setOpen] = useState<any>(null);
	const list = useQuery({ queryKey: ['corrections', status, page], queryFn: () => api(`/api/corrections${qs({ status, page })}`) });
	return (
		<>
			<div className="filters"><Tabs value={status} onChange={(s) => { setStatus(s); setPage(1); }} tabs={[{ key: 'new', label: 'To triage' }, { key: 'applied', label: 'Applied' }, { key: 'ignored', label: 'Ignored' }]} /></div>
			<Card tone="amber">
				{list.isLoading ? <Loading /> : !list.data.items.length ? <Empty>Nothing here</Empty> : (
					<table className="tbl"><thead><tr><th>When</th><th>Kind</th><th>Issue</th><th>Before → after</th><th>By</th><th /></tr></thead>
						<tbody>{list.data.items.map((k: any) => (
							<tr key={k.id} className={open?.id === k.id ? 'sel' : ''}><td className="small nowrap">{dt(k.created_at)}</td><td><span className="pill">{KIND[k.kind]}</span></td><td>#{k.issue_id} {k.title}<div className="small muted">{k.note}</div></td>
								<td className="small">{fmt(k.before)} → {fmt(k.after)}</td><td className="small">{k.created_by}</td>
								<td>{k.triage_status === 'new' ? <button className="btn small primary" onClick={() => setOpen(k)}>Triage</button> : <span className="small">{k.triage_action}</span>}</td></tr>))}</tbody></table>
				)}
				{list.data && <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
			</Card>
			{open && <Triage k={open} onDone={() => { setOpen(null); qc.invalidateQueries({ queryKey: ['corrections'] }); }} />}
		</>
	);
}

function Triage({ k, onDone }: { k: any; onDone: () => void }) {
	const base = k.anonymised_body || `Subject: ${k.subject || ''}\n\n${k.evidence_quote || ''}`;
	const isNeg = ['false_positive', 'review_rejected'].includes(k.kind);
	const expected = isNeg ? { has_issue: false, issues: [], working: [] } : { has_issue: true, issues: [{ category: k.after?.category || k.category, criticality: k.after?.criticality || k.criticality }], working: [] };
	const [alias, setAlias] = useState({ kind: 'customers', id: '', value: '' });
	const [glossary, setGlossary] = useState({ title: '', body: '' });
	const [ex, setEx] = useState({ on: false, golden: false, body: base, expected: JSON.stringify(expected, null, 2) });
	const [note, setNote] = useState('');
	const masters = useQuery({ queryKey: ['kb', alias.kind, 'approved-all'], queryFn: () => api(`/api/kb/${alias.kind}?pageSize=500`) });
	const save = useMutation({
		mutationFn: (ignore: boolean) => {
			let exp: any;
			try { exp = JSON.parse(ex.expected); } catch { throw new Error('Expected output is not valid JSON'); }
			const email = { subject: k.subject || '', from: 'person@example.com', body: ex.body };
			return api(`/api/corrections/${k.id}/triage`, { body: {
				ignore, note,
				alias: alias.id && alias.value ? { kind: alias.kind, id: Number(alias.id), value: alias.value } : undefined,
				glossary: glossary.title ? glossary : undefined,
				fewShot: ex.on ? { label: isNeg ? 'negative' : 'positive', title: `${KIND[k.kind]}: ${k.title}`, email, expected: exp } : undefined,
				golden: ex.golden ? { name: `${KIND[k.kind]} #${k.id}`, email, expected: exp } : undefined,
			} });
		},
		onSuccess: onDone,
	});
	return (
		<Card title={`Triage correction #${k.id}: ${KIND[k.kind]}`} tone="blue" right={<button className="btn small" onClick={onDone}>Close</button>}>
			<div className="grid2">
				<div>
					<h4 style={{ marginTop: 0 }}>Add or merge an alias</h4>
					<div className="row" style={{ marginTop: 0 }}><select value={alias.kind} onChange={(e) => setAlias({ kind: e.target.value, id: '', value: alias.value })}><option value="customers">Customer</option><option value="vehicles">Vehicle</option><option value="parties">Person or vendor</option></select>
						<select value={alias.id} onChange={(e) => setAlias({ ...alias, id: e.target.value })}><option value="">Record…</option>{(masters.data?.items || []).map((m: any) => <option key={m.id} value={m.id}>{m.name || m.registration}</option>)}</select>
						<input placeholder="Alias as written in email" value={alias.value} onChange={(e) => setAlias({ ...alias, value: e.target.value })} /></div>
					<h4>Add a glossary term</h4>
					<div className="row" style={{ marginTop: 0 }}><input placeholder="Term" value={glossary.title} onChange={(e) => setGlossary({ ...glossary, title: e.target.value })} /><input placeholder="Meaning" value={glossary.body} onChange={(e) => setGlossary({ ...glossary, body: e.target.value })} style={{ flex: 1 }} /></div>
					<h4>Note (e.g. "adjust routing rule", "prompt: polite thanks is not praise")</h4>
					<input value={note} onChange={(e) => setNote(e.target.value)} style={{ width: '100%' }} />
				</div>
				<div>
					<h4 style={{ marginTop: 0 }}>Promote as a labelled example</h4>
					<label className="inline"><input type="checkbox" checked={ex.on} onChange={(e) => setEx({ ...ex, on: e.target.checked })} /> Few-shot example</label>
					<label className="inline"><input type="checkbox" checked={ex.golden} onChange={(e) => setEx({ ...ex, golden: e.target.checked })} /> Golden evaluation case</label>
					<label className="f">Email text, anonymised (check and edit before saving: no real names, numbers or addresses)<textarea rows={6} value={ex.body} onChange={(e) => setEx({ ...ex, body: e.target.value })} /></label>
					<label className="f">Expected output<textarea className="code" style={{ minHeight: 120 }} value={ex.expected} onChange={(e) => setEx({ ...ex, expected: e.target.value })} /></label>
				</div>
			</div>
			<div className="row"><button className="btn primary" onClick={() => save.mutate(false)}>Apply</button><button className="btn" onClick={() => save.mutate(true)}>Ignore</button></div>
			<ErrorBox error={save.error} />
		</Card>
	);
}

function Metrics() {
	const q = useQuery({ queryKey: ['quality-metrics'], queryFn: () => api('/api/quality/metrics') });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const { d7, d30, thresholds: t, breaches7, alerts } = q.data;
	const rows = [
		['Evidence-match rate', 'evidenceMatchRate', `≥ ${pct(t.evidenceMatchMin)}`, (v: number) => v >= t.evidenceMatchMin],
		['Entity-resolution rate', 'entityResolutionRate', `≥ ${pct(t.entityResolutionMin)}`, (v: number) => v >= t.entityResolutionMin],
		['Critic rejection rate', 'criticRejectionRate', `≤ ${pct(t.criticRejectionMax)}`, (v: number) => v <= t.criticRejectionMax],
		['Issues needing entity confirmation', 'entityConfirmationRate', `≤ ${pct(t.entityConfirmationMax)}`, (v: number) => v <= t.entityConfirmationMax],
		['Dismissed as false positive', 'falsePositiveRate', `≤ ${pct(t.falsePositiveMax)}`, (v: number) => v <= t.falsePositiveMax],
	] as const;
	return (
		<>
			{breaches7.length > 0 && <div className="error">{breaches7.join(' · ')}</div>}
			<Card title="Last 7 and 30 days" tone="purple" right={<span className="small muted">{d7.candidates} candidates and {d7.issues} issues in 7 days · thresholds in Settings → Grounding</span>}>
				<table className="tbl"><thead><tr><th>Measure</th><th className="num">7 days</th><th className="num">30 days</th><th>Target</th></tr></thead>
					<tbody>{rows.map(([label, key, target, ok]) => (
						<tr key={key}><td>{label}</td>{[d7, d30].map((m: any, i) => <td key={i} className="num" style={{ color: m[key] == null ? undefined : ok(m[key]) ? 'var(--ok)' : 'var(--pink)' }}>{pct(m[key])}</td>)}<td className="small muted">{target}</td></tr>))}</tbody></table>
			</Card>
			<Card title="Metric alerts" tone="amber">{alerts.length ? alerts.map((a: any, i: number) => <div key={i} className="small">{dt(a.created_at)}: {a.error}</div>) : <Empty>None</Empty>}</Card>
		</>
	);
}

function Golden() {
	const q = useQuery({ queryKey: ['golden'], queryFn: () => api('/api/golden') });
	if (q.isLoading) return <Loading />;
	return (
		<Card title={`Golden evaluation set (${q.data.length} cases)`} tone="teal" right={<span className="small muted">Run it from Prompts → Evaluate, or in CI: npm run eval</span>}>
			<table className="tbl small"><thead><tr><th>Name</th><th>Email</th><th>Expected</th><th>Source</th></tr></thead>
				<tbody>{q.data.map((g: any) => <tr key={g.id} className={g.active ? '' : 'dim'}><td>{g.name}</td><td>{g.email.subject}</td><td>{g.expected.has_issue ? g.expected.issues.map((i: any) => `${i.category} (${i.criticality})`).join(', ') : g.expected.working.length ? `working: ${g.expected.working.join(', ')}` : 'no issue'}</td><td className="muted">{g.source}</td></tr>)}</tbody></table>
		</Card>
	);
}

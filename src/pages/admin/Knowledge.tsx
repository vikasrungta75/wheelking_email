import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../../api';
import { Card, Title, Tabs, Loading, ErrorBox, Pager, Empty } from '../../components/ui';
import { useLookups } from '../../components/issues';
import { dt } from '../../lib/format';

type Tab = 'customers' | 'vehicles' | 'parties' | 'proposed' | 'entries' | 'fewshot';

export default function Knowledge({ embedded }: { embedded?: boolean }) {
	const [tab, setTab] = useState<Tab>('customers');
	return (
		<div className={embedded ? 'subpage' : 'page'}>
			{!embedded && <Title small kw="Knowledge" rest="base" sub="What the AI is grounded on. Only approved master records count as verified; names found in email are proposed here and never trusted until approved. Every change is versioned." />}
			<Tabs<Tab> value={tab} onChange={setTab} tabs={[{ key: 'customers', label: 'Customers' }, { key: 'vehicles', label: 'Vehicles' }, { key: 'parties', label: 'Staff, drivers, vendors' }, { key: 'proposed', label: 'Proposed from email' }, { key: 'entries', label: 'Glossary and SOPs' }, { key: 'fewshot', label: 'Few-shot examples' }]} />
			{['customers', 'vehicles', 'parties'].includes(tab) && <Master kind={tab as any} />}
			{tab === 'proposed' && <Proposed />}
			{tab === 'entries' && <Entries />}
			{tab === 'fewshot' && <FewShot />}
		</div>
	);
}

const HEAD: Record<string, string> = {
	customers: 'name,aliases,email_domains,key_account\nSahyadri Auto Components Pvt Ltd,Sahyadri Auto;SACPL,sahyadri-auto.example,yes',
	vehicles: 'registration,aliases,ownership\nTRK-4512,,owned\nTRL-53012,,owned',
	parties: 'name,type,aliases,emails,department_id\nRamesh Yadav,driver,Ramesh,,',
};

function Master({ kind }: { kind: 'customers' | 'vehicles' | 'parties' }) {
	const qc = useQueryClient();
	const L = useLookups().data;
	const [search, setSearch] = useState('');
	const [page, setPage] = useState(1);
	const [f, setF] = useState<any>(null);
	const [hist, setHist] = useState<number | null>(null);
	const file = useRef<HTMLInputElement>(null);
	const list = useQuery({ queryKey: ['kb', kind, search, page], queryFn: () => api(`/api/kb/${kind}${qs({ q: search, page, pageSize: 50 })}`) });
	const versions = useQuery({ queryKey: ['kbv', kind, hist], queryFn: () => api(`/api/kb-versions/${kind}/${hist}`), enabled: !!hist });
	const save = useMutation({ mutationFn: () => api(`/api/kb/${kind}`, { body: f }), onSuccess: () => { setF(null); qc.invalidateQueries({ queryKey: ['kb'] }); } });
	const upload = useMutation({ mutationFn: async () => { const x = file.current?.files?.[0]; if (!x) throw new Error('Choose a CSV file'); return api(`/api/kb/${kind}/import`, { raw: await x.text() }); }, onSuccess: () => qc.invalidateQueries({ queryKey: ['kb'] }) });
	const blank = kind === 'customers' ? { name: '', aliases: [], email_domains: [], key_account: false } : kind === 'vehicles' ? { registration: '', aliases: [], ownership: 'owned' } : { name: '', type: 'driver', aliases: [], emails: [], department_id: null };
	const list2 = (v: string[]) => (v || []).join('; ');
	const parse = (s: string) => s.split(/[;,]/).map((x) => x.trim()).filter(Boolean);
	return (
		<>
			<Card tone="blue" right={<>
				<input placeholder="Search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
				<button className="btn pink" onClick={() => setF({ ...blank })}>Add</button>
			</>} title={kind === 'customers' ? 'Customer master' : kind === 'vehicles' ? 'Vehicle master' : 'Staff, drivers and vendors'}>
				{f && <div className="card" style={{ marginBottom: 14 }}>
					<div className="grid3">
						{kind === 'vehicles' ? <label className="f">Fleet number (TRK-4512, TRL-53012 or VIN)<input value={f.registration} onChange={(e) => setF({ ...f, registration: e.target.value })} /></label> : <label className="f">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>}
						<label className="f">Aliases (separated by ;)<input value={list2(f.aliases)} onChange={(e) => setF({ ...f, aliases: parse(e.target.value) })} /></label>
						{kind === 'customers' && <label className="f">Email domains<input value={list2(f.email_domains)} onChange={(e) => setF({ ...f, email_domains: parse(e.target.value) })} /></label>}
						{kind === 'vehicles' && <label className="f">Ownership<select value={f.ownership} onChange={(e) => setF({ ...f, ownership: e.target.value })}><option value="owned">Owned</option><option value="market">Partner carrier</option><option value="unknown">Unknown</option></select></label>}
						{kind === 'parties' && <label className="f">Type<select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option>employee</option><option>driver</option><option>vendor</option><option>department</option></select></label>}
						{kind === 'parties' && <label className="f">Emails<input value={list2(f.emails)} onChange={(e) => setF({ ...f, emails: parse(e.target.value) })} /></label>}
						{kind === 'parties' && <label className="f">Department<select value={f.department_id || ''} onChange={(e) => setF({ ...f, department_id: e.target.value ? Number(e.target.value) : null })}><option value="">—</option>{(L?.allDepartments || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
					</div>
					{kind === 'customers' && <label className="inline" style={{ marginTop: 10 }}><input type="checkbox" checked={!!f.key_account} onChange={(e) => setF({ ...f, key_account: e.target.checked })} /> Key account (issues are raised one level)</label>}
					<div className="row"><button className="btn primary" onClick={() => save.mutate()}>Save</button><button className="btn" onClick={() => setF(null)}>Cancel</button></div>
					<ErrorBox error={save.error} />
				</div>}
				{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data.items.length ? <Empty>No records yet. Add them or upload a CSV.</Empty> : (
					<table className="tbl"><thead><tr><th>{kind === 'vehicles' ? 'Fleet number' : 'Name'}</th><th>Aliases</th>{kind === 'customers' && <><th>Domains</th><th>Key account</th></>}{kind === 'vehicles' && <th>Ownership</th>}{kind === 'parties' && <><th>Type</th><th>Department</th></>}<th>Source</th><th /></tr></thead>
						<tbody>{list.data.items.map((x: any) => (
							<tr key={x.id}><td><b>{x.name || x.registration}</b></td><td className="small">{list2(x.aliases)}</td>
								{kind === 'customers' && <><td className="small">{list2(x.email_domains)}</td><td>{x.key_account ? <span className="pill bad">key account</span> : ''}</td></>}
								{kind === 'vehicles' && <td>{x.ownership}</td>}
								{kind === 'parties' && <><td>{x.type}</td><td>{(L?.allDepartments || []).find((d: any) => d.id === x.department_id)?.name || '—'}</td></>}
								<td className="small muted">{x.source}</td><td className="nowrap"><button className="btn small" onClick={() => setF(x)}>Edit</button> <button className="btn small" onClick={() => setHist(hist === x.id ? null : x.id)}>History</button></td></tr>))}</tbody></table>
				)}
				{list.data && <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />}
				{hist && <div className="card" style={{ marginTop: 12 }}><h4 style={{ marginTop: 0 }}>Version history</h4>{versions.isLoading ? <Loading /> : (versions.data || []).map((v: any) => <div key={v.version} className="small">v{v.version} · {dt(v.changed_at)} · {v.changed_by} · {v.note}</div>)}</div>}
			</Card>
			<Card title="Upload a CSV" tone="amber">
				<p className="small muted" style={{ marginTop: 0 }}>First row is the header. Lists inside a cell are separated by ";". Existing records with the same name or registration are updated. Example:</p>
				<pre className="json">{HEAD[kind]}</pre>
				<div className="row"><input type="file" accept=".csv" ref={file} /><button className="btn" onClick={() => upload.mutate()} disabled={upload.isPending}>Upload</button></div>
				{upload.data && <div className="small ok">{upload.data.added} added, {upload.data.updated} updated{upload.data.errors.length ? `, ${upload.data.errors.length} rows with errors: ${upload.data.errors.slice(0, 3).join('; ')}` : ''}</div>}
				<ErrorBox error={upload.error} />
			</Card>
		</>
	);
}

function Proposed() {
	const qc = useQueryClient();
	const [kind, setKind] = useState<'customers' | 'vehicles' | 'parties'>('customers');
	const list = useQuery({ queryKey: ['kb', kind, 'proposed'], queryFn: () => api(`/api/kb/${kind}?status=proposed&pageSize=200`) });
	const approved = useQuery({ queryKey: ['kb', kind, 'approved-all'], queryFn: () => api(`/api/kb/${kind}?pageSize=500`) });
	const [into, setInto] = useState<Record<number, string>>({});
	const decide = useMutation({ mutationFn: (x: any) => api(`/api/kb/${kind}/${x.id}/decide`, { body: x.b }), onSuccess: () => qc.invalidateQueries({ queryKey: ['kb'] }) });
	return (
		<Card title="Entities seen in email, waiting for approval" tone="amber" right={<Tabs value={kind} onChange={setKind} tabs={[{ key: 'customers', label: 'Customers' }, { key: 'vehicles', label: 'Vehicles' }, { key: 'parties', label: 'People and vendors' }]} />}>
			<p className="small muted" style={{ marginTop: 0 }}>Approve a new record, merge it into an existing one (its name becomes an alias, so "ABC Logistics" and "ABC Logistics Pvt Ltd" count as one), or reject it. Issues that named it become verified.</p>
			{list.isLoading ? <Loading /> : !list.data.items.length ? <Empty>Nothing waiting</Empty> : (
				<table className="tbl"><thead><tr><th>Seen as</th><th className="num">Times seen</th><th>First seen</th><th>Merge into</th><th /></tr></thead>
					<tbody>{list.data.items.map((x: any) => (
						<tr key={x.id}><td><b>{x.name || x.registration}</b>{x.type ? <span className="muted small"> ({x.type})</span> : null}</td><td className="num">{x.seen_count}</td><td className="small">{dt(x.created_at)}</td>
							<td><select value={into[x.id] || ''} onChange={(e) => setInto({ ...into, [x.id]: e.target.value })}><option value="">Choose…</option>{(approved.data?.items || []).map((a: any) => <option key={a.id} value={a.id}>{a.name || a.registration}</option>)}</select></td>
							<td className="nowrap"><button className="btn small primary" onClick={() => decide.mutate({ id: x.id, b: { action: 'approve' } })}>Approve</button> <button className="btn small" disabled={!into[x.id]} onClick={() => decide.mutate({ id: x.id, b: { action: 'merge', into: Number(into[x.id]) } })}>Merge</button> <button className="btn small danger" onClick={() => decide.mutate({ id: x.id, b: { action: 'reject' } })}>Reject</button></td></tr>))}</tbody></table>
			)}
			<ErrorBox error={decide.error} />
		</Card>
	);
}

function Entries() {
	const qc = useQueryClient();
	const list = useQuery({ queryKey: ['kb-entries'], queryFn: () => api('/api/kb-entries') });
	const [f, setF] = useState<any>(null);
	const save = useMutation({ mutationFn: () => api('/api/kb-entries', { body: f }), onSuccess: () => { setF(null); qc.invalidateQueries({ queryKey: ['kb-entries'] }); } });
	return (
		<Card title="Glossary, service standards and category definitions" tone="purple" right={<button className="btn pink" onClick={() => setF({ kind: 'glossary', title: '', body: '' })}>Add</button>}>
			<p className="small muted" style={{ marginTop: 0 }}>All active entries are written into the extraction prompt (Admin → Prompts shows the result).</p>
			{f && <div className="card" style={{ marginBottom: 12 }}>
				<div className="grid3"><label className="f">Kind<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="glossary">Glossary term</option><option value="sop">Service standard / SOP</option><option value="category_definition">Category definition</option></select></label>
					<label className="f">Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label></div>
				<label className="f">Text<textarea rows={4} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></label>
				<div className="row"><label className="inline"><input type="checkbox" checked={f.active !== false} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label><button className="btn primary" onClick={() => save.mutate()}>Save</button><button className="btn" onClick={() => setF(null)}>Cancel</button></div>
				<ErrorBox error={save.error} />
			</div>}
			{list.isLoading ? <Loading /> : <table className="tbl"><thead><tr><th>Kind</th><th>Title</th><th>Text</th><th>Version</th><th /></tr></thead>
				<tbody>{list.data.map((x: any) => <tr key={x.id} className={x.active ? '' : 'dim'}><td className="small">{x.kind.replace('_', ' ')}</td><td><b>{x.title}</b></td><td className="small">{x.body}</td><td className="small">v{x.version} · {x.updated_by}</td><td><button className="btn small" onClick={() => setF(x)}>Edit</button></td></tr>)}</tbody></table>}
		</Card>
	);
}

function FewShot() {
	const qc = useQueryClient();
	const list = useQuery({ queryKey: ['fewshot'], queryFn: () => api('/api/few-shot') });
	const [f, setF] = useState<any>(null);
	const [err, setErr] = useState('');
	const save = useMutation({ mutationFn: () => api('/api/few-shot', { body: f }), onSuccess: () => { setF(null); qc.invalidateQueries({ queryKey: ['fewshot'] }); } });
	return (
		<Card title="Few-shot examples (approved, versioned)" tone="teal" right={<button className="btn pink" onClick={() => setF({ label: 'positive', title: '', email: { subject: '', from: '', body: '' }, expected: { has_issue: true, issues: [], working: [] } })}>Add</button>}>
			<p className="small muted" style={{ marginTop: 0 }}>Active examples are shown to the model with every email. Use synthetic or anonymised text only. Corrections can be promoted here from Quality and corrections.</p>
			{f && <div className="card" style={{ marginBottom: 12 }}>
				<div className="grid3"><label className="f">Label<select value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })}><option value="positive">Issue (positive)</option><option value="negative">Not an issue (negative)</option><option value="working">Working well</option></select></label>
					<label className="f">Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label><label className="f">Subject<input value={f.email.subject} onChange={(e) => setF({ ...f, email: { ...f.email, subject: e.target.value } })} /></label></div>
				<label className="f">Email text<textarea rows={5} value={f.email.body} onChange={(e) => setF({ ...f, email: { ...f.email, body: e.target.value } })} /></label>
				<label className="f">Expected output (JSON)<textarea className="code" style={{ minHeight: 140 }} defaultValue={JSON.stringify(f.expected, null, 2)} onBlur={(e) => { try { setF({ ...f, expected: JSON.parse(e.target.value) }); setErr(''); } catch { setErr('Expected output is not valid JSON'); } }} /></label>
				<div className="row"><label className="inline"><input type="checkbox" checked={f.active !== false} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label><button className="btn primary" disabled={!!err} onClick={() => save.mutate()}>Save</button><button className="btn" onClick={() => setF(null)}>Cancel</button></div>
				{err && <div className="error">{err}</div>}<ErrorBox error={save.error} />
			</div>}
			{list.isLoading ? <Loading /> : <table className="tbl"><thead><tr><th>Label</th><th>Title</th><th>Email</th><th>Source</th><th /></tr></thead>
				<tbody>{list.data.map((x: any) => <tr key={x.id} className={x.active ? '' : 'dim'}><td>{x.label}</td><td><b>{x.title}</b></td><td className="small">{x.email.subject}: {String(x.email.body).slice(0, 140)}</td><td className="small muted">{x.source}</td><td><button className="btn small" onClick={() => setF(x)}>Edit</button></td></tr>)}</tbody></table>}
		</Card>
	);
}

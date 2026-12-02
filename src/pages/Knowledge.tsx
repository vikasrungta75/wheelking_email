import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Card, Loading, ErrorBox, Tabs, Cat } from '../components/ui';
import { Markdown } from '../lib/md';
import { dt, n } from '../lib/format';
import { useMe } from '../App';

const USES = [{ k: 'threads', l: 'Conversations' }, { k: 'digest', l: 'Daily briefing' }, { k: 'reports', l: 'Naming new reports' }];

export default function Knowledge() {
	const [tab, setTab] = useState('docs');
	return (
		<div className="page">
			<div className="page-h"><h1>Knowledge & Skills</h1></div>
			<p className="muted">What the AI follows. <b>Skills</b> say how to do a job; <b>knowledge</b> holds Wheel King's facts. The <b>report catalogue</b> is how each kind of system report is recognised, grouped and counted.</p>
			<Tabs value={tab} onChange={setTab} tabs={[{ key: 'docs', label: 'Skills and knowledge' }, { key: 'catalogue', label: 'Report catalogue' }]} />
			{tab === 'docs' ? <Docs /> : <Catalogue />}
		</div>
	);
}

function Docs() {
	const qc = useQueryClient();
	const me = useMe();
	const isAdmin = me.user.role === 'admin';
	const q = useQuery({ queryKey: ['kb'], queryFn: () => api('/api/kb') });
	const [id, setId] = useState<number | null>(null);
	const [draft, setDraft] = useState<any>(null);
	const [preview, setPreview] = useState(false);
	const docs = q.data?.docs || [];
	const cur = docs.find((x: any) => x.id === id) || docs[0];
	useEffect(() => { if (cur) setDraft({ ...cur }); }, [cur?.id, cur?.updated_at]);
	const versions = useQuery({ queryKey: ['kb-v', cur?.id], queryFn: () => api(`/api/kb/${cur.id}/versions`), enabled: !!cur });
	const save = useMutation({ mutationFn: () => api(`/api/kb/${cur.id}`, { method: 'PATCH', body: { title: draft.title, body: draft.body, used_for: draft.used_for, enabled: draft.enabled, kind: draft.kind } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['kb'] }); qc.invalidateQueries({ queryKey: ['kb-v'] }); } });
	const create = useMutation({ mutationFn: (kind: string) => api('/api/kb', { body: { kind, title: kind === 'skill' ? 'New skill' : 'New knowledge', body: '', used_for: ['threads', 'digest'] } }), onSuccess: (d: any) => { qc.invalidateQueries({ queryKey: ['kb'] }); setId(d.id); } });
	const del = useMutation({ mutationFn: () => api(`/api/kb/${cur.id}`, { method: 'DELETE' }), onSuccess: () => { setId(null); qc.invalidateQueries({ queryKey: ['kb'] }); } });
	const reset = useMutation({ mutationFn: () => api('/api/kb/reset', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['kb'] }) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const dirty = draft && cur && (draft.body !== cur.body || draft.title !== cur.title || draft.enabled !== cur.enabled || draft.kind !== cur.kind || String(draft.used_for) !== String(cur.used_for));
	return (
		<div className="grid2 wide-right">
			<Card title="Documents" right={isAdmin && <><button className="btn small" onClick={() => create.mutate('skill')}>+ Skill</button> <button className="btn small" onClick={() => create.mutate('knowledge')}>+ Knowledge</button></>}>
				{['skill', 'knowledge'].map((k) => (
					<div key={k}><div className="list-h">{k === 'skill' ? 'Skills' : 'Knowledge'}</div>
						<ul className="daylist">{docs.filter((x: any) => x.kind === k).map((x: any) => <li key={x.id} className={cur?.id === x.id ? 'on' : ''} onClick={() => setId(x.id)}>{x.title}{!x.enabled && <small>off</small>}</li>)}</ul></div>))}
				{isAdmin && <button className="link small" onClick={() => confirm('Put back the documents Ravity prepared? Your edits to them are kept as earlier versions.') && reset.mutate()}>Restore Ravity's versions</button>}
			</Card>
			{draft && cur && (
				<Card title={isAdmin ? <input className="title-input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /> : draft.title}
					right={<button className="btn small" onClick={() => setPreview(!preview)}>{preview ? 'Edit' : 'Preview'}</button>}>
					<div className="row wrap">
						<select value={draft.kind} disabled={!isAdmin} onChange={(e) => setDraft({ ...draft, kind: e.target.value })}><option value="skill">Skill</option><option value="knowledge">Knowledge</option></select>
						<span className="muted small">Used for:</span>
						{USES.map((u) => <label key={u.k} className="inline small"><input type="checkbox" disabled={!isAdmin} checked={draft.used_for.includes(u.k)} onChange={(e) => setDraft({ ...draft, used_for: e.target.checked ? [...draft.used_for, u.k] : draft.used_for.filter((x: string) => x !== u.k) })} /> {u.l}</label>)}
						<label className="inline small"><input type="checkbox" disabled={!isAdmin} checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} /> On</label>
					</div>
					{preview ? <div className="md-box"><Markdown text={draft.body} /></div> : <textarea className="editor" value={draft.body} readOnly={!isAdmin} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />}
					<div className="row">
						{isAdmin && <button className="btn primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</button>}
						{isAdmin && dirty && <button className="btn" onClick={() => setDraft({ ...cur })}>Undo changes</button>}
						<span className="muted small">{n(draft.body.length)} characters · saved {dt(cur.updated_at)} by {cur.updated_by || '—'}</span>
						{isAdmin && <button className="link small danger" onClick={() => confirm(`Delete "${cur.title}"?`) && del.mutate()}>Delete</button>}
					</div>
					<ErrorBox error={save.error} />
					{(versions.data || []).length > 0 && <details><summary className="small muted">Earlier versions ({versions.data.length})</summary>
						<ul className="versions">{versions.data.map((v: any) => <li key={v.id}>{dt(v.created_at)} · {v.created_by || '—'} {isAdmin && <button className="link small" onClick={() => setDraft({ ...draft, body: v.body })}>Load into editor</button>}</li>)}</ul></details>}
				</Card>)}
		</div>
	);
}

function Catalogue() {
	const qc = useQueryClient();
	const me = useMe();
	const isAdmin = me.user.role === 'admin';
	const q = useQuery({ queryKey: ['catalogue'], queryFn: () => api('/api/catalogue') });
	const [find, setFind] = useState('');
	const [edit, setEdit] = useState<any>(null);
	const save = useMutation({ mutationFn: (b: any) => api(`/api/catalogue/${encodeURIComponent(b.key)}`, { method: 'PATCH', body: b.patch }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['catalogue'] }); setEdit(null); } });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const cats = q.data.categories;
	const list = q.data.families.filter((f: any) => !find || `${f.name} ${f.key}`.toLowerCase().includes(find.toLowerCase()));
	return (
		<Card title={`${q.data.families.length} kinds of report email`} right={<input placeholder="Find" value={find} onChange={(e) => setFind(e.target.value)} />}>
			<p className="small muted">New kinds are added automatically when they first arrive (marked <i>new</i>) and the AI names them. <b>Alert</b> = raise an alert when the same item stays in this report for the number of days set in Settings → Alerts.</p>
			<table className="tbl">
				<thead><tr><th>Name</th><th>Group</th><th>Kind</th><th>Identifying column</th><th>Alert</th><th>On</th><th className="num">Emails</th><th>Last</th>{isAdmin && <th />}</tr></thead>
				<tbody>{list.map((f: any) => edit?.key === f.key ? (
					<tr key={f.key} className="sel">
						<td><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /><textarea rows={2} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder="What it tells Wheel King" /></td>
						<td><select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>{cats.map((c: any) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></td>
						<td><select value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}><option value="exception">exception</option><option value="kpi">kpi</option><option value="notice">notice</option></select></td>
						<td><select value={edit.entity_column || ''} onChange={(e) => setEdit({ ...edit, entity_column: e.target.value })}><option value="">(none)</option>{(f.columns || []).map((c: string) => <option key={c}>{c}</option>)}</select></td>
						<td><input type="checkbox" checked={edit.alert} onChange={(e) => setEdit({ ...edit, alert: e.target.checked })} /></td>
						<td><input type="checkbox" checked={edit.enabled} onChange={(e) => setEdit({ ...edit, enabled: e.target.checked })} /></td>
						<td className="num">{n(f.emails)}</td><td />
						<td className="nowrap"><button className="btn small primary" onClick={() => save.mutate({ key: f.key, patch: { name: edit.name, description: edit.description, category: edit.category, kind: edit.kind, entity_column: edit.entity_column, alert: edit.alert, enabled: edit.enabled } })}>Save</button> <button className="btn small" onClick={() => setEdit(null)}>Cancel</button></td>
					</tr>) : (
					<tr key={f.key}>
						<td><b>{f.name}</b>{['auto', 'auto-failed'].includes(f.source) && <span className="tag">new</span>}<div className="small muted">{f.description}</div></td>
						<td><Cat c={f.category} label={cats.find((c: any) => c.key === f.category)?.label} /></td><td>{f.kind}</td><td>{f.entity_column || '—'}</td>
						<td>{f.alert ? '✓' : ''}</td><td>{f.enabled ? '✓' : 'off'}</td><td className="num">{n(f.emails)}</td><td className="small">{dt(f.last_at)}</td>
						{isAdmin && <td><button className="btn small" onClick={() => setEdit({ ...f })}>Edit</button></td>}
					</tr>))}</tbody>
			</table>
			<ErrorBox error={save.error} />
		</Card>
	);
}

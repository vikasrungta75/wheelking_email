import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Level, Loading, ErrorBox, Empty } from './ui';
import { dt, d, STATUS_LABEL } from '../lib/format';

export const useLookups = () => useQuery({ queryKey: ['lookups'], queryFn: () => api('/api/lookups'), staleTime: 300_000 });

/** Filter bar shared by Current, Historical and Working Well. Values live in the URL. */
export function Filters({ sp, set, kind, lookups }: { sp: URLSearchParams; set: (k: string, v: string) => void; kind: 'current' | 'historical' | 'working'; lookups: any }) {
	const [q, setQ] = useState(sp.get('q') || '');
	const L = lookups || {};
	return (
		<div className="filters">
			<select value={sp.get('department') || ''} onChange={(e) => set('department', e.target.value)}>
				<option value="">All departments</option>
				{(L.departments || []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
				{L.seesUnassigned && <option value="unassigned">Unassigned</option>}
			</select>
			{kind !== 'working' && <>
				<select value={sp.get('criticality') || ''} onChange={(e) => set('criticality', e.target.value)}>
					<option value="">All criticality</option>{(L.levels || []).map((l: string) => <option key={l}>{l}</option>)}
				</select>
				<select value={sp.get('category') || ''} onChange={(e) => set('category', e.target.value)}>
					<option value="">All categories</option>
					{(L.categories || []).filter((c: any) => !c.parent_id).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
				</select>
				<select value={sp.get('status') || ''} onChange={(e) => set('status', e.target.value)}>
					<option value="">{kind === 'current' ? 'Open, acknowledged, in progress' : 'Any status'}</option>
					{(L.statuses || []).map((s: string) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
				</select>
				<select value={sp.get('owner') || ''} onChange={(e) => set('owner', e.target.value)}>
					<option value="">Any owner</option><option value="me">Mine</option><option value="none">No owner</option>
					{(L.users || []).map((u: any) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
				</select>
			</>}
			{kind === 'working' && <select value={sp.get('type') || ''} onChange={(e) => set('type', e.target.value)}>
				<option value="">All types</option><option value="positive_feedback">Positive feedback</option><option value="sla_met">SLA met / on time</option><option value="resolved_confirmed">Confirmed resolved</option><option value="clean_handling">Handled cleanly</option>
			</select>}
			<select value={sp.get('mailbox') || ''} onChange={(e) => set('mailbox', e.target.value)}>
				<option value="">All mailboxes</option>{(L.mailboxes || []).map((m: any) => <option key={m.id} value={m.id}>{m.address}</option>)}
			</select>
			{kind !== 'historical' && L.window?.days?.length === 2 && (
				<select value={sp.get('day') || ''} onChange={(e) => set('day', e.target.value)}>
					<option value="">D and D-1</option><option value="D">D only (today)</option><option value="D-1">D-1 only (yesterday)</option>
				</select>
			)}
			{kind === 'historical' && <><input type="date" value={sp.get('from') || ''} onChange={(e) => set('from', e.target.value)} title="From" /><input type="date" value={sp.get('to') || ''} onChange={(e) => set('to', e.target.value)} title="To" /></>}
			<input placeholder="Customer" defaultValue={sp.get('customer') || ''} onBlur={(e) => set('customer', e.target.value)} style={{ width: 130 }} />
			<input placeholder="Vehicle" defaultValue={sp.get('vehicle') || ''} onBlur={(e) => set('vehicle', e.target.value)} style={{ width: 120 }} />
			<form onSubmit={(e) => { e.preventDefault(); set('q', q); }}><input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 170 }} /></form>
			{kind === 'current' && <label className="inline small"><input type="checkbox" checked={sp.get('showResolved') === '1'} onChange={(e) => set('showResolved', e.target.checked ? '1' : '')} /> Show resolved</label>}
		</div>
	);
}

export const Vehicles = ({ list }: { list: any[] }) => (
	<>{(list || []).map((v: any) => <span key={v.reg} className={`pill ${v.verified ? '' : 'warn'}`} title={v.verified ? 'In the vehicle master' : 'Not in the vehicle master: needs confirmation'} style={{ marginRight: 4 }}>{v.reg}{v.verified ? '' : ' ?'}</span>)}</>
);
export const Entity = ({ name, verified, kind }: { name: string | null; verified: boolean; kind: string }) =>
	name ? <span title={verified ? `In the ${kind} master` : `Not in the ${kind} master: needs confirmation`}>{name}{!verified && <span className="pill warn" style={{ marginLeft: 4 }}>unverified</span>}</span> : <span className="muted">—</span>;

export function IssueTable({ items, onOpen, selected, showDay }: { items: any[]; onOpen: (id: number) => void; selected?: number; showDay?: boolean }) {
	if (!items.length) return <Empty>No issues match</Empty>;
	return (
		<div className="table-wrap">
			<table className="tbl">
				<thead><tr><th>Criticality</th><th>Title</th><th>Department</th><th>Customer</th><th>Vehicle(s)</th><th>Category</th><th>Mailbox</th><th>{showDay ? 'Email day' : 'Age'}</th><th>Owner</th><th>Status</th></tr></thead>
				<tbody>{items.map((i) => (
					<tr key={i.id} className={`click ${['resolved', 'dismissed'].includes(i.status) ? 'dim' : ''} ${selected === i.id ? 'sel' : ''}`} onClick={() => onOpen(i.id)}>
						<td><Level v={i.criticality} />{i.escalation_count > 0 && <span className="pill bad" style={{ marginLeft: 4 }} title="Raised by an escalation rule">raised</span>}</td>
						<td><b>{i.title}</b>{i.recurring_of && <span className="pill info" style={{ marginLeft: 6 }}>recurring</span>}{i.verification === 'needs_review' && <span className="pill warn" style={{ marginLeft: 6 }}>needs review</span>}</td>
						<td style={{ color: i.department_id ? undefined : 'var(--pink)' }}>{i.department}</td>
						<td><Entity name={i.customer} verified={i.customer_verified} kind="customer" /></td>
						<td><Vehicles list={i.vehicles} /></td>
						<td className="small">{i.category}</td>
						<td className="small muted">{i.mailbox?.split('@')[0]}</td>
						<td className="nowrap">{showDay ? d(i.email_day) : i.age}</td>
						<td className="small">{i.owner || <span className="muted">—</span>}</td>
						<td className={`small status-${i.status}`}>{STATUS_LABEL[i.status]}</td>
					</tr>))}</tbody>
			</table>
		</div>
	);
}

const EVENT_LABEL: Record<string, string> = { created: 'Flagged', followup: 'New email on this issue', criticality: 'Criticality changed', escalated: 'Escalated by rule', status: 'Status', owner: 'Owner', department: 'Department', category: 'Category', note: 'Note', false_positive: 'Marked false positive', merged: 'Merged into another issue', merged_in: 'Duplicate merged in', recurring: 'Recurring', moved_to_historical: 'Moved to Historical', review: 'Review', entities: 'Entities corrected' };

export function IssueDrawer({ id, onClose }: { id: number; onClose: () => void }) {
	const qc = useQueryClient();
	const L = useLookups().data;
	const q = useQuery({ queryKey: ['issue', id], queryFn: () => api(`/api/issues/${id}`) });
	const [note, setNote] = useState('');
	const [reason, setReason] = useState('');
	const [mergeInto, setMergeInto] = useState('');
	const refresh = () => { qc.invalidateQueries({ queryKey: ['issue', id] }); qc.invalidateQueries({ queryKey: ['issues'] }); qc.invalidateQueries({ queryKey: ['summary'] }); };
	const patch = useMutation({ mutationFn: (b: any) => api(`/api/issues/${id}`, { method: 'PATCH', body: { ...b, reason } }), onSuccess: () => { setNote(''); setReason(''); refresh(); } });
	const merge = useMutation({ mutationFn: () => api(`/api/issues/${id}/merge`, { body: { into: Number(mergeInto), reason } }), onSuccess: refresh });
	const review = useMutation({ mutationFn: (approve: boolean) => api(`/api/issues/${id}/review`, { body: { approve, reason } }), onSuccess: refresh });
	const i = q.data;
	const canAct = L?.canAct;
	return (
		<>
			<div className="drawer-bg" onClick={onClose} />
			<aside className="drawer">
				<div className="row" style={{ justifyContent: 'space-between', marginTop: 0 }}><span className="muted small">Issue #{id}{i ? ` · ${i.section === 'current' ? 'Current' : 'Historical'}` : ''}</span><button className="btn small" onClick={onClose}>Close</button></div>
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
					<>
						<h2>{i.title}</h2>
						<div className="row" style={{ marginTop: 4 }}>
							<Level v={i.criticality} /><span className="pill">{i.category}{i.sub_category ? ` / ${i.sub_category}` : ''}</span><span className="pill">{i.department}</span>
							<span className={`pill ${i.status === 'open' ? 'bad' : ''}`}>{STATUS_LABEL[i.status]}</span>
							{i.verification === 'needs_review' && <span className="pill warn">needs review</span>}
							{i.false_positive && <span className="pill">false positive</span>}
						</div>
						<p>{i.summary}</p>
						<h4>Why it was flagged</h4>
						<p style={{ margin: 0 }}>{i.criticality_reason}{i.base_criticality !== i.criticality ? ` (rated ${i.base_criticality} by the model)` : ''}</p>
						{(i.escalations || []).length > 0 && <ul className="small">{i.escalations.map((e: any, k: number) => <li key={k}>Raised one level: {e.detail}</li>)}</ul>}
						<h4>Action required</h4><p style={{ margin: 0 }}>{i.action_required}{i.deadline ? ` · deadline ${d(i.deadline)}` : ''}</p>
						<h4>Evidence</h4><div className="quote">"{i.evidence_quote}"</div>
						<h4>Details</h4>
						<dl className="kv">
							<dt>Customer</dt><dd><Entity name={i.customer} verified={i.customer_verified} kind="customer" /></dd>
							<dt>Vehicle(s)</dt><dd>{(i.vehicles || []).length ? <Vehicles list={i.vehicles} /> : '—'}</dd>
							<dt>Responsible</dt><dd><Entity name={i.party} verified={i.party_verified} kind="staff, driver and vendor" />{i.party_type && i.party_type !== 'unknown' ? <span className="muted small"> ({i.party_type})</span> : null}</dd>
							<dt>Owner</dt><dd>{i.owner || '—'}</dd>
							<dt>First email</dt><dd>{dt(i.first_email_at)} ({i.age} ago){i.followup_count ? ` · ${i.followup_count + 1} emails` : ''}</dd>
							<dt>Department from</dt><dd className="small muted">{i.department_source}</dd>
							<dt>Confidence</dt><dd>{Math.round(i.confidence * 100)}%</dd>
						</dl>
						{canAct && (
							<>
								<h4>Act on it</h4>
								<div className="row">
									<select value={i.status} onChange={(e) => patch.mutate({ status: e.target.value })}>{(L?.statuses || []).map((s: string) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
									<select value={i.owner_user_id || ''} onChange={(e) => patch.mutate({ owner_user_id: e.target.value ? Number(e.target.value) : null })}><option value="">No owner</option>{(L?.users || []).map((u: any) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}</select>
								</div>
								<div className="row">
									<input placeholder="Reason (needed to change criticality, department, category)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1 }} />
								</div>
								<div className="row">
									<select value={i.criticality} onChange={(e) => patch.mutate({ criticality: e.target.value })}>{(L?.levels || []).map((l: string) => <option key={l}>{l}</option>)}</select>
									<select value={i.department_id || ''} onChange={(e) => patch.mutate({ department_id: e.target.value ? Number(e.target.value) : null })}><option value="">Unassigned</option>{(L?.allDepartments || []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
									<select value={i.category_id || ''} onChange={(e) => patch.mutate({ category_id: Number(e.target.value) })}>{(L?.categories || []).filter((c: any) => !c.parent_id).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
								</div>
								<div className="row">
									<input placeholder="Add a note" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1 }} />
									<button className="btn" disabled={!note.trim()} onClick={() => patch.mutate({ note })}>Add note</button>
								</div>
								<div className="row">
									{i.verification === 'needs_review' && <><button className="btn primary" onClick={() => review.mutate(true)}>Approve: show it</button><button className="btn danger" onClick={() => review.mutate(false)}>Reject</button></>}
									{!i.false_positive && i.verification === 'verified' && <button className="btn danger" onClick={() => confirm('Mark as a false positive? It is dismissed and used to improve the analysis.') && patch.mutate({ false_positive: true })}>Mark false positive</button>}
									<input placeholder="Duplicate of issue #" value={mergeInto} onChange={(e) => setMergeInto(e.target.value.replace(/\D/g, ''))} style={{ width: 150 }} />
									<button className="btn" disabled={!mergeInto} onClick={() => merge.mutate()}>Merge</button>
								</div>
								<ErrorBox error={patch.error || merge.error || review.error} />
							</>
						)}
						<h4>Emails</h4>
						<table className="tbl"><tbody>{i.emails.map((e: any) => (
							<tr key={e.id}><td className="nowrap small">{dt(e.received_at)}</td><td><b>{e.subject}</b><div className="small muted">{e.sender_name || e.sender} · {(e.mailboxes || []).join(', ')}{e.role !== 'origin' ? ` · ${e.role}` : ''}</div>{e.evidence_quote && e.role !== 'origin' && <div className="small">"{e.evidence_quote}"</div>}</td>
								<td>{e.web_link ? <a href={e.web_link} target="_blank" rel="noreferrer">Open in Outlook</a> : <span className="muted small">no link</span>}</td></tr>))}</tbody></table>
						{(i.links.length > 0 || i.related.length > 0) && <h4>Related issues</h4>}
						{i.links.map((l: any) => <div key={`${l.kind}${l.id}`} className="small">{l.kind === 'recurring' ? 'Recurring: previously raised as' : l.kind === 'recurring_by' ? 'Raised again later as' : l.kind === 'merged' ? 'Merged in:' : 'Merged into'} #{l.id} {l.title} ({d(l.email_day)}, {STATUS_LABEL[l.status]})</div>)}
						{i.related.length > 0 && <table className="tbl"><tbody>{i.related.map((r: any) => <tr key={r.id}><td><Level v={r.criticality} /></td><td>#{r.id} {r.title}</td><td className="small muted">{r.relation}</td><td className="small">{d(r.email_day)}</td><td className="small">{STATUS_LABEL[r.status]}</td></tr>)}</tbody></table>}
						<h4>Activity</h4>
						<ul className="timeline">{i.events.map((e: any, k: number) => (
							<li key={k}><b>{EVENT_LABEL[e.type] || e.type}</b> <span className="muted small">{dt(e.at)} · {e.actor}</span>
								{e.type === 'note' && <div>{e.after?.note}</div>}
								{['status', 'owner', 'criticality', 'department', 'category'].includes(e.type) && <div className="small">{String(Object.values(e.before || {})[0] ?? '—')} → {String(Object.values(e.after || {})[0] ?? '—')}</div>}
								{e.reason && <div className="small muted">{e.reason}</div>}</li>))}</ul>
					</>
				)}
			</aside>
		</>
	);
}

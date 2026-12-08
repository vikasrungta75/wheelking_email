import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
	Search, X, ExternalLink, Mail, Truck, Building2, User, UserCheck, CalendarClock, Gauge, Target, TrendingUp, Link2,
	StickyNote, CheckCircle2, PlayCircle, Eye, Quote, Repeat, SlidersHorizontal, Route as RouteIcon, MousePointerClick, History,
} from 'lucide-react';
import { api } from '../api';
import { Level, Loading, ErrorBox, Empty, SortTh } from './ui';
import { CategoryIcon, DepartmentIcon, Avatar } from './icons';
import { dt, d, n, STATUS_LABEL } from '../lib/format';
import { useMe } from '../App';

export const useLookups = () => useQuery({ queryKey: ['lookups'], queryFn: () => api('/api/lookups'), staleTime: 300_000 });

/** Filter bar shared by Current, Historical and Working well. Values live in the URL. */
export function Filters({ sp, set, kind, lookups, hideDepartment }: { sp: URLSearchParams; set: (k: string, v: string) => void; kind: 'current' | 'historical' | 'working'; lookups: any; hideDepartment?: boolean }) {
	const [q, setQ] = useState(sp.get('q') || '');
	useEffect(() => setQ(sp.get('q') || ''), [sp]);
	const L = lookups || {};
	const active = ['criticality', 'category', 'status', 'owner', 'mailbox', 'day', 'customer', 'vehicle', 'q', 'type', 'from', 'to', 'showResolved', ...(hideDepartment ? [] : ['department'])].filter((k) => sp.get(k));
	const clear = () => active.forEach((k) => set(k, ''));
	const moreKeys = ['mailbox', 'day', 'customer', 'vehicle', 'showResolved', ...(kind === 'current' ? ['owner'] : [])];
	const moreActive = moreKeys.filter((k) => sp.get(k)).length;
	const [more, setMore] = useState(moreActive > 0);
	const showMore = more || kind === 'historical';
	return (
		<div className="filters">
			<form className="search" onSubmit={(e) => { e.preventDefault(); set('q', q); }}>
				<Search size={15} aria-hidden />
				<input placeholder="Search title, summary, evidence" value={q} onChange={(e) => setQ(e.target.value)} onBlur={() => q !== (sp.get('q') || '') && set('q', q)} />
			</form>
			{!hideDepartment && (
				<select value={sp.get('department') || ''} onChange={(e) => set('department', e.target.value)}>
					<option value="">All departments</option>
					{(L.departments || []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
					{L.seesUnassigned && <option value="unassigned">Unassigned</option>}
				</select>
			)}
			{kind !== 'working' && <>
				<select value={sp.get('criticality') || ''} onChange={(e) => set('criticality', e.target.value)}>
					<option value="">Any criticality</option>{(L.levels || []).map((l: string) => <option key={l}>{l}</option>)}
				</select>
				<select value={sp.get('category') || ''} onChange={(e) => set('category', e.target.value)}>
					<option value="">Any category</option>
					{(L.categories || []).filter((c: any) => !c.parent_id).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
				</select>
				<select value={sp.get('status') || ''} onChange={(e) => set('status', e.target.value)}>
					<option value="">{kind === 'current' ? 'Open and in progress' : 'Any status'}</option>
					{(L.statuses || []).map((s: string) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
				</select>
				{(kind !== 'current' || showMore) && <select value={sp.get('owner') || ''} onChange={(e) => set('owner', e.target.value)}>
					<option value="">Any owner</option><option value="me">Mine</option><option value="none">No owner</option>
					{(L.users || []).map((u: any) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
				</select>}
			</>}
			{kind === 'working' && <select value={sp.get('type') || ''} onChange={(e) => set('type', e.target.value)}>
				<option value="">All types</option><option value="positive_feedback">Positive feedback</option><option value="sla_met">On time / SLA met</option><option value="resolved_confirmed">Confirmed resolved</option><option value="clean_handling">Handled cleanly</option>
			</select>}
			{kind !== 'historical' && <button className={`btn small ${more ? 'on' : ''}`} onClick={() => setMore(!more)}><SlidersHorizontal size={13} /> {more ? 'Fewer filters' : 'More filters'}{moreActive ? ` (${moreActive})` : ''}</button>}
			{showMore && (L.mailboxes || []).length > 1 && (
				<select value={sp.get('mailbox') || ''} onChange={(e) => set('mailbox', e.target.value)}>
					<option value="">All mailboxes</option>{(L.mailboxes || []).map((m: any) => <option key={m.id} value={m.id}>{m.address}</option>)}
				</select>
			)}
			{showMore && kind !== 'historical' && L.window?.days?.length === 2 && (
				<select value={sp.get('day') || ''} onChange={(e) => set('day', e.target.value)}>
					<option value="">Today and yesterday</option><option value="D">Today only</option><option value="D-1">Yesterday only</option>
				</select>
			)}
			{kind === 'historical' && <><input type="date" value={sp.get('from') || ''} onChange={(e) => set('from', e.target.value)} title="From" /><input type="date" value={sp.get('to') || ''} onChange={(e) => set('to', e.target.value)} title="To" /></>}
			{showMore && <input placeholder="Customer" defaultValue={sp.get('customer') || ''} key={`c${sp.get('customer')}`} onBlur={(e) => set('customer', e.target.value)} style={{ width: 120 }} />}
			{showMore && <input placeholder="Truck or trailer" defaultValue={sp.get('vehicle') || ''} key={`v${sp.get('vehicle')}`} onBlur={(e) => set('vehicle', e.target.value)} style={{ width: 130 }} />}
			{showMore && kind === 'current' && <label className="inline small"><input type="checkbox" checked={sp.get('showResolved') === '1'} onChange={(e) => set('showResolved', e.target.checked ? '1' : '')} /> Show resolved</label>}
			{active.length > 0 && <button className="link small" onClick={clear}><X size={13} /> Clear filters</button>}
		</div>
	);
}

export const Vehicles = ({ list }: { list: any[] }) => (
	<>{(list || []).map((v: any) => <span key={v.reg} className={`chip-eq ${v.verified ? '' : 'warn'}`} title={v.verified ? 'In the knowledge base' : 'Not in the knowledge base yet'}><Truck size={12} aria-hidden />{v.reg}</span>)}</>
);
export const Entity = ({ name, verified, kind }: { name: string | null; verified: boolean; kind: string }) =>
	name ? <span title={verified ? `In the ${kind} list` : `Not in the ${kind} list yet`}>{name}{!verified && <span className="pill warn" style={{ marginLeft: 4 }}>unverified</span>}</span> : <span className="muted">—</span>;

/** Department tabs with the number of issues in brackets and a pink marker for open Critical issues. */
export function DeptTabs({ rows, departments, seesUnassigned, selected, onSelect, critKey = 'Critical', label = 'issues' }: {
	rows: any[]; departments: { id: number; name: string }[]; seesUnassigned?: boolean; selected: string; onSelect: (id: string) => void; critKey?: string | null; label?: string;
}) {
	const byId = new Map(rows.map((r) => [r.id === 0 ? 'unassigned' : String(r.id), r]));
	const tabs = [
		...departments.map((x) => ({ id: String(x.id), name: x.name })),
		...(seesUnassigned ? [{ id: 'unassigned', name: 'Unassigned' }] : []),
	];
	const total = rows.reduce((a, r) => a + (r.total || 0), 0);
	const critTotal = critKey ? rows.reduce((a, r) => a + (r[critKey] || 0), 0) : 0;
	const Tab = ({ id, name, count, crit }: { id: string; name: string; count: number; crit: number }) => (
		<button className={`dtab ${selected === id ? 'on' : ''} ${id === 'unassigned' && count ? 'unassigned' : ''} ${count ? '' : 'zero'}`} onClick={() => onSelect(id)} title={crit ? `${crit} Critical` : `${count} ${label}`}>
			<DepartmentIcon name={id === '' ? 'All' : name} size={15} />
			<span>{name}</span>
			<span className="dtab-n">({n(count)})</span>
			{crit > 0 && <span className="dtab-crit" aria-label={`${crit} Critical`}>{crit}</span>}
		</button>
	);
	return (
		<div className="dtabs" role="tablist">
			<Tab id="" name="All" count={total} crit={critTotal} />
			{tabs.map((t) => { const r = byId.get(t.id); return <Tab key={t.id} id={t.id} name={t.name} count={r?.total || 0} crit={critKey ? r?.[critKey] || 0 : 0} />; })}
		</div>
	);
}

/** Compact two-line issue rows for the list next to the details panel. Arrow keys (or j / k) move the selection. */
export function IssueList({ items, onOpen, selected, showDay }: { items: any[]; onOpen: (id: number) => void; selected?: number | null; showDay?: boolean }) {
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			const t = e.target as HTMLElement;
			if (['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
			const dir = e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' || e.key === 'k' ? -1 : 0;
			if (!dir || !items.length) return;
			e.preventDefault();
			const k = items.findIndex((i) => i.id === selected);
			const next = items[Math.min(items.length - 1, Math.max(0, k < 0 ? 0 : k + dir))];
			onOpen(next.id);
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [items, selected, onOpen]);
	useEffect(() => { ref.current?.querySelector('.irow.sel')?.scrollIntoView({ block: 'nearest' }); }, [selected]);
	if (!items.length) return <Empty>No issues match these filters</Empty>;
	return (
		<div className="ilist" ref={ref}>
			{items.map((i) => (
				<button key={i.id} className={`irow lvl-${i.criticality} ${selected === i.id ? 'sel' : ''} ${['resolved', 'dismissed'].includes(i.status) ? 'dim' : ''}`} onClick={() => onOpen(i.id)}>
					<span className="irow-ico"><CategoryIcon name={i.category} size={17} /></span>
					<span className="irow-body">
						<span className="irow-top">
							<b className="irow-title">{i.title}</b>
							<span className={`st st-${i.status}`}>{STATUS_LABEL[i.status]}</span>
							{i.owner ? <Avatar name={i.owner} size={20} /> : null}
							<span className="irow-age">{showDay ? d(i.email_day) : i.age}</span>
						</span>
						<span className="irow-meta">
							<Level v={i.criticality} />
							{i.escalation_count > 0 && <span className="pill bad" title="Raised one level by an escalation rule"><TrendingUp size={11} /> raised</span>}
							{i.recurring_of && <span className="pill info"><Repeat size={11} /> recurring</span>}
							{i.verification === 'needs_review' && <span className="pill warn"><Eye size={11} /> review</span>}
							<span className={`irow-dept ${i.department_id ? '' : 'unassigned'}`}><DepartmentIcon name={i.department} size={12} />{i.department}</span>
							{i.customer && <span className="irow-cust"><Building2 size={12} />{i.customer}</span>}
							{(i.vehicles || []).slice(0, 2).map((v: any) => <span key={v.reg} className="chip-eq"><Truck size={11} />{v.reg}</span>)}
						</span>
					</span>
				</button>
			))}
		</div>
	);
}

/** Full-width scannable table of issues (shown when no issue is open). Headers sort on the server. */
export function IssueTable({ items, onOpen, selected, startIndex = 0, sort, dir, onSort, showDay }: { items: any[]; onOpen: (id: number) => void; selected?: number | null; startIndex?: number; sort: string; dir: string; onSort: (col: string) => void; showDay?: boolean }) {
	if (!items.length) return <Empty>No issues match these filters</Empty>;
	const th = (label: string, col: string, num?: boolean) => <SortTh label={label} col={col} sort={sort} dir={dir} onSort={onSort} num={num} />;
	return (
		<div className="table-wrap">
			<table className="tbl itbl">
				<thead><tr>
					<th className="num">#</th>
					{th('Criticality', 'criticality')}
					{th('Problem', 'title')}
					{th('Customer', 'customer')}
					{th('Department', 'department')}
					<th>Equipment</th>
					{th(showDay ? 'Email day' : 'Age', showDay ? 'date' : 'age')}
					{th('Status', 'status')}
				</tr></thead>
				<tbody>{items.map((i, k) => (
					<tr key={i.id} className={`click ${selected === i.id ? 'sel' : ''} ${['resolved', 'dismissed'].includes(i.status) ? 'dim' : ''}`} onClick={() => onOpen(i.id)}>
						<td className="num muted">{startIndex + k + 1}</td>
						<td><Level v={i.criticality} />{i.escalation_count > 0 && <span className="pill bad" style={{ marginLeft: 4 }} title="Raised by a rule"><TrendingUp size={10} /></span>}</td>
						<td><span className="itbl-title"><CategoryIcon name={i.category} size={15} /><b>{i.title}</b></span>{(i.recurring_of || i.verification === 'needs_review') && <span className="small muted"> {i.recurring_of ? 'recurring' : ''}{i.verification === 'needs_review' ? ' · needs review' : ''}</span>}</td>
						<td>{i.customer ? <Entity name={i.customer} verified={i.customer_verified} kind="customer" /> : <span className="muted">—</span>}</td>
						<td className={i.department_id ? '' : 'unassigned-t'}><span className="cellflex"><DepartmentIcon name={i.department} size={13} />{i.department}</span></td>
						<td>{(i.vehicles || []).length ? <Vehicles list={i.vehicles} /> : <span className="muted">—</span>}</td>
						<td className="nowrap">{showDay ? d(i.email_day) : i.age}</td>
						<td><span className={`st st-${i.status}`}>{STATUS_LABEL[i.status]}</span>{i.owner ? <Avatar name={i.owner} size={18} /> : null}</td>
					</tr>))}</tbody>
			</table>
		</div>
	);
}

const EVENT_LABEL: Record<string, string> = { created: 'Flagged', followup: 'New email on this issue', criticality: 'Criticality changed', escalated: 'Escalated by rule', status: 'Status changed', owner: 'Owner changed', department: 'Department changed', category: 'Category changed', note: 'Note', false_positive: 'Marked false positive', merged: 'Merged into another issue', merged_in: 'Duplicate merged in', recurring: 'Recurring', moved_to_historical: 'Moved to Historical', review: 'Reviewed', entities: 'Details corrected' };

/** Empty state for the details panel. */
export function DetailEmpty({ count }: { count?: number }) {
	return (
		<div className="detail-empty">
			<span className="detail-empty-ico"><MousePointerClick size={26} /></span>
			<h3>Select an issue</h3>
			<p className="muted">The evidence from the email, what to do next, the emails on the thread and the full history appear here.{count ? ` Use the arrow keys to move through the ${count} issues.` : ''}</p>
		</div>
	);
}

/** Issue details in the right-hand panel of the same page (no popup). */
export function IssueDetail({ id, onClose, onOpen }: { id: number; onClose: () => void; onOpen?: (id: number) => void }) {
	const qc = useQueryClient();
	const me = useMe();
	const L = useLookups().data;
	const q = useQuery({ queryKey: ['issue', id], queryFn: () => api(`/api/issues/${id}`) });
	const [note, setNote] = useState('');
	const [reason, setReason] = useState('');
	const [mergeInto, setMergeInto] = useState('');
	const [allRelated, setAllRelated] = useState(false);
	const scroller = useRef<HTMLDivElement>(null);
	useEffect(() => { scroller.current?.scrollTo({ top: 0 }); setNote(''); setReason(''); setMergeInto(''); setAllRelated(false); }, [id]);
	const refresh = () => { qc.invalidateQueries({ queryKey: ['issue', id] }); qc.invalidateQueries({ queryKey: ['issues'] }); qc.invalidateQueries({ queryKey: ['summary'] }); };
	const patch = useMutation({ mutationFn: (b: any) => api(`/api/issues/${id}`, { method: 'PATCH', body: { ...b, reason } }), onSuccess: () => { setNote(''); setReason(''); refresh(); } });
	const merge = useMutation({ mutationFn: () => api(`/api/issues/${id}/merge`, { body: { into: Number(mergeInto), reason } }), onSuccess: refresh });
	const review = useMutation({ mutationFn: (approve: boolean) => api(`/api/issues/${id}/review`, { body: { approve, reason } }), onSuccess: refresh });
	const i = q.data;
	const canAct = L?.canAct;
	const origin = i?.emails?.find((e: any) => e.role === 'origin') || i?.emails?.[0];
	// one combined, de-duplicated "same issue over time" list from the thread links and the related issues
	const relLabel: Record<string, string> = { recurring: 'Earlier', recurring_by: 'Later', merged: 'Merged in', merged_into: 'Merged into' };
	const related = i ? (() => {
		const seen = new Set<number>(); const out: any[] = [];
		for (const l of i.links || []) if (!seen.has(l.id)) { seen.add(l.id); out.push({ id: l.id, title: l.title, status: l.status, day: l.email_day, rel: relLabel[l.kind] || 'Linked' }); }
		for (const r of i.related || []) if (!seen.has(r.id)) { seen.add(r.id); out.push({ id: r.id, title: r.title, status: r.status, day: r.email_day, rel: r.relation }); }
		return out;
	})() : [];
	const closed = i && ['resolved', 'dismissed'].includes(i.status);
	return (
		<div className={`detail lvl-${i?.criticality || 'none'}`} ref={scroller}>
			{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
				<>
					<div className="detail-head">
						<div className="detail-head-top">
							<Level v={i.criticality} />
							<span className={`st st-${i.status}`}>{STATUS_LABEL[i.status]}</span>
							{i.verification === 'needs_review' && <span className="pill warn"><Eye size={11} /> needs review</span>}
							{i.false_positive && <span className="pill">false positive</span>}
							<span className="muted small detail-id">#{i.id} · {i.section === 'current' ? 'Current' : <><History size={12} /> Historical</>}</span>
							<button className="btn small back-btn" onClick={onClose}>Back to list</button>
							<button className="icon-btn" onClick={onClose} title="Close (Esc)" aria-label="Close"><X size={18} /></button>
						</div>
						<h2>{i.title}</h2>
						<div className="detail-tags">
							<span className="tag"><CategoryIcon name={i.category} size={14} />{i.category}{i.sub_category ? ` · ${i.sub_category}` : ''}</span>
							<span className={`tag ${i.department_id ? '' : 'unassigned'}`}><DepartmentIcon name={i.department} size={14} />{i.department}</span>
							<span className="tag"><CalendarClock size={14} />{i.age} ago{i.followup_count ? ` · ${i.followup_count + 1} emails` : ''}</span>
						</div>
						{canAct && (
							<div className="detail-actions">
								{!i.owner_user_id && <button className="btn" onClick={() => patch.mutate({ owner_user_id: me.user.id })}><UserCheck size={15} /> Assign to me</button>}
								{i.status === 'open' && <button className="btn" onClick={() => patch.mutate({ status: 'acknowledged' })}><Eye size={15} /> Acknowledge</button>}
								{['open', 'acknowledged'].includes(i.status) && <button className="btn" onClick={() => patch.mutate({ status: 'in_progress' })}><PlayCircle size={15} /> Start work</button>}
								{!closed && <button className="btn primary" onClick={() => patch.mutate({ status: 'resolved' })}><CheckCircle2 size={15} /> Resolve</button>}
								{closed && <button className="btn" onClick={() => patch.mutate({ status: 'open' })}>Reopen</button>}
								{origin?.web_link && <a className="btn ghost" href={origin.web_link} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open in Outlook</a>}
							</div>
						)}
						{!canAct && origin?.web_link && <div className="detail-actions"><a className="btn ghost" href={origin.web_link} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open in Outlook</a></div>}
						{i.verification === 'needs_review' && canAct && (
							<div className="review-bar"><Eye size={16} /><span>The checks were not sure about this one. Approve it to show it on the list, or reject it.</span>
								<button className="btn small primary" onClick={() => review.mutate(true)}>Approve</button><button className="btn small danger" onClick={() => review.mutate(false)}>Reject</button></div>
						)}
						<ErrorBox error={patch.error || merge.error || review.error} />
					</div>

					<div className="detail-body">
						<p className="detail-summary">{i.summary}</p>

						<div className="evidence">
							<Quote size={18} className="evidence-ico" aria-hidden />
							<div><div className="evidence-q">{i.evidence_quote}</div>
								<div className="small muted">{origin ? <>From {origin.sender_name || origin.sender} · {dt(origin.received_at)}</> : 'From the email'}</div></div>
						</div>

						<div className="callouts">
							<div className="callout pink"><h4><Target size={15} /> Action required</h4><p>{i.action_required || '—'}</p>{i.deadline && <span className="pill bad"><CalendarClock size={11} /> by {d(i.deadline)}</span>}</div>
							<div className="callout navy"><h4><TrendingUp size={15} /> Why {i.criticality}</h4><p>{i.criticality_reason}{i.base_criticality !== i.criticality ? ` Rated ${i.base_criticality} by the model.` : ''}</p>
								{(i.escalations || []).map((e: any, k: number) => <div key={k} className="small esc">Raised one level: {e.detail}</div>)}</div>
						</div>

						<section className="dsec">
							<h3 className="dsec-h">Details</h3>
							<div className="facts">
								<Fact icon={<Building2 size={15} />} label="Customer"><Entity name={i.customer} verified={i.customer_verified} kind="customer" /></Fact>
								<Fact icon={<Truck size={15} />} label="Trucks and trailers">{(i.vehicles || []).length ? <Vehicles list={i.vehicles} /> : <span className="muted">—</span>}</Fact>
								<Fact icon={<User size={15} />} label="Responsible"><Entity name={i.party} verified={i.party_verified} kind="people and vendors" />{i.party_type && i.party_type !== 'unknown' ? <span className="muted small"> ({i.party_type})</span> : null}</Fact>
								<Fact icon={<UserCheck size={15} />} label="Owner">{canAct ? (
									<select className="inline-select" value={i.owner_user_id || ''} onChange={(e) => patch.mutate({ owner_user_id: e.target.value ? Number(e.target.value) : null })}><option value="">No owner</option>{(L?.users || []).map((u: any) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}</select>
								) : (i.owner || <span className="muted">—</span>)}</Fact>
								<Fact icon={<Mail size={15} />} label="First email">{dt(i.first_email_at)}</Fact>
								<Fact icon={<RouteIcon size={15} />} label="Department set by"><span className="small">{i.department_source}</span></Fact>
								<Fact icon={<Gauge size={15} />} label="Confidence"><span className="conf"><i style={{ width: `${Math.round(i.confidence * 100)}%` }} /></span> {Math.round(i.confidence * 100)}%</Fact>
							</div>
						</section>

						{canAct && (
							<section className="dsec">
								<h3 className="dsec-h"><StickyNote size={15} /> Add a note</h3>
								<div className="note-row">
									<input placeholder="What was done, who was called, next step" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && note.trim() && patch.mutate({ note })} />
									<button className="btn" disabled={!note.trim()} onClick={() => patch.mutate({ note })}>Add</button>
								</div>
							</section>
						)}

						<section className="dsec">
							<h3 className="dsec-h"><Mail size={15} /> Emails <span className="muted">({i.emails.length})</span></h3>
							<div className="emails">{i.emails.map((e: any) => (
								<div key={e.id} className="email">
									<div className="email-top"><b>{e.subject}</b>{e.web_link && <a href={e.web_link} target="_blank" rel="noreferrer" title="Open in Outlook"><ExternalLink size={14} /></a>}</div>
									<div className="small muted">{e.sender_name || e.sender} · {dt(e.received_at)}{e.role !== 'origin' ? ` · ${e.role}` : ''}</div>
									{e.evidence_quote && e.role !== 'origin' && <div className="small email-q">"{e.evidence_quote}"</div>}
								</div>))}</div>
						</section>

						{related.length > 0 && (
							<section className="dsec">
								<h3 className="dsec-h"><Link2 size={15} /> Same issue over time <span className="muted">({related.length})</span></h3>
								<p className="small muted" style={{ margin: '-4px 0 8px' }}>Earlier and later times this came up — same thread, customer, equipment or responsible party.</p>
								{(allRelated ? related : related.slice(0, 6)).map((r: any) => (
									<div key={r.id} className={`related ${onOpen ? 'click' : ''}`} onClick={() => onOpen?.(r.id)}>
										<span className="related-rel small">{r.rel}</span>
										<span className="related-t">#{r.id} {r.title}</span>
										<span className="small muted nowrap">{d(r.day)} · {STATUS_LABEL[r.status]}</span>
									</div>))}
								{related.length > 6 && <button className="link small" onClick={() => setAllRelated(!allRelated)}>{allRelated ? 'Show fewer' : `Show all ${related.length}`}</button>}
							</section>
						)}

						<section className="dsec">
							<h3 className="dsec-h"><History size={15} /> Activity</h3>
							<ul className="timeline">{i.events.map((e: any, k: number) => (
								<li key={k} className={`ev-${e.type}`}><b>{EVENT_LABEL[e.type] || e.type}</b> <span className="muted small">{dt(e.at)} · {e.actor}</span>
									{e.type === 'note' && <div>{e.after?.note}</div>}
									{['status', 'owner', 'criticality', 'department', 'category'].includes(e.type) && <div className="small">{label(Object.values(e.before || {})[0])} → {label(Object.values(e.after || {})[0])}</div>}
									{e.reason && <div className="small muted">{e.reason}</div>}</li>))}</ul>
						</section>

						{canAct && (
							<details className="dsec correct">
								<summary><SlidersHorizontal size={15} /> Correct or reassign</summary>
								<p className="small muted">Changes to criticality, department or category need a reason. Every correction is used to improve the analysis.</p>
								<input placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }} />
								<div className="correct-grid">
									<label>Criticality<select value={i.criticality} onChange={(e) => patch.mutate({ criticality: e.target.value })}>{(L?.levels || []).map((l: string) => <option key={l}>{l}</option>)}</select></label>
									<label>Department<select value={i.department_id || ''} onChange={(e) => patch.mutate({ department_id: e.target.value ? Number(e.target.value) : null })}><option value="">Unassigned</option>{(L?.allDepartments || []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
									<label>Category<select value={i.category_id || ''} onChange={(e) => patch.mutate({ category_id: Number(e.target.value) })}>{(L?.categories || []).filter((c: any) => !c.parent_id).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
									<label>Status<select value={i.status} onChange={(e) => patch.mutate({ status: e.target.value })}>{(L?.statuses || []).map((s: string) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select></label>
								</div>
								<div className="row">
									<input placeholder="Duplicate of issue #" value={mergeInto} onChange={(e) => setMergeInto(e.target.value.replace(/\D/g, ''))} style={{ width: 170 }} />
									<button className="btn" disabled={!mergeInto} onClick={() => merge.mutate()}>Merge</button>
									{!i.false_positive && i.verification === 'verified' && <button className="btn danger" onClick={() => confirm('Mark as a false positive? It is dismissed and used to improve the analysis.') && patch.mutate({ false_positive: true })}>Not a real issue</button>}
								</div>
							</details>
						)}
					</div>
				</>
			)}
		</div>
	);
}

const label = (v: unknown) => (v == null || v === '' ? '—' : STATUS_LABEL[String(v)] || String(v));

function Fact({ icon, label: l, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
	return <div className="fact"><span className="fact-ico">{icon}</span><div><div className="fact-l">{l}</div><div className="fact-v">{children}</div></div></div>;
}

/** List on the left, details on the right. On narrow screens the details replace the list. */
export function Split({ list, detail, hasSelection }: { list: React.ReactNode; detail: React.ReactNode; hasSelection: boolean }) {
	return <div className={`split ${hasSelection ? 'has-sel' : ''}`}><div className="split-list">{list}</div><div className="split-detail">{detail}</div></div>;
}

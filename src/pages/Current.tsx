import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Title, Tile, Tabs, Pager, DeptStrip, Loading, ErrorBox, Empty } from '../components/ui';
import { Filters, IssueTable, IssueDrawer, useLookups, Vehicles, Entity } from '../components/issues';
import { d, dt, ago, WORKING_LABEL } from '../lib/format';

type View = 'list' | 'bydept' | 'working' | 'review';
const FILTER_KEYS = ['department', 'criticality', 'category', 'mailbox', 'status', 'showResolved', 'customer', 'vehicle', 'owner', 'day', 'q', 'type'];

export default function Current() {
	const [sp, setSp] = useSearchParams();
	const view = (sp.get('view') || 'list') as View;
	const issueId = sp.get('issue') ? Number(sp.get('issue')) : null;
	const pageNo = Number(sp.get('page') || 1);
	const set = (k: string, v: string) => { const p = new URLSearchParams(sp); if (v) p.set(k, v); else p.delete(k); if (k !== 'page' && k !== 'issue') p.delete('page'); setSp(p, { replace: true }); };
	const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, sp.get(k)]));
	const lookups = useLookups();
	const summary = useQuery({ queryKey: ['summary', filters], queryFn: () => api(`/api/issues/current/summary${qs(filters)}`), refetchInterval: 60_000 });
	const listParams = { ...filters, page: pageNo, pageSize: 50, ...(view === 'review' ? { verification: 'needs_review' } : {}) };
	const list = useQuery({ queryKey: ['issues', 'current', listParams, view], queryFn: () => api(`/api/issues/current${qs({ ...listParams, pageSize: view === 'bydept' ? 200 : 50 })}`), refetchInterval: 60_000, enabled: view !== 'working' });
	const s = summary.data;
	const w = s?.window;
	const lastOk = s?.lastRun?.finished_at;
	const stale = !lastOk || Date.now() - new Date(lastOk).getTime() > (s?.intervalMinutes || 15) * 3 * 60_000;
	const mbErr = (s?.mailboxes || []).some((m: any) => m.enabled && m.last_error);
	const tileOn = (k: string, v: string) => sp.get(k) === v;
	const toggle = (k: string, v: string) => { const p = new URLSearchParams(sp); for (const f of ['criticality', 'department']) p.delete(f); if (!tileOn(k, v)) p.set(k, v); p.set('view', 'list'); p.delete('page'); setSp(p, { replace: true }); };
	return (
		<div className="page">
			<div className="page-h">
				<Title kw="Current" rest="issues" sub={w ? <>Emails from {w.days.length === 2 ? <>yesterday ({d(w.firstDay)}) and </> : null}today ({d(w.today)}). Older issues move to Historical automatically.</> : ' '} />
				<div className="health" title={(s?.mailboxes || []).map((m: any) => `${m.address}: ${m.last_error || (m.paused ? 'paused' : 'ok')}`).join('\n')}>
					<span className={`dot ${s?.running ? 'warn' : mbErr || stale ? 'bad' : 'ok'}`} />
					{s?.running ? 'Analysing now…' : lastOk ? `Last analysed ${ago(lastOk)} (${dt(lastOk)})` : 'Not analysed yet'}{mbErr ? ' · a mailbox has an error' : ''}
				</div>
			</div>
			{summary.error && <ErrorBox error={summary.error} />}
			<div className="tiles">
				<Tile label="Critical open" value={s?.tiles.critical ?? '…'} accent="var(--crit)" on={tileOn('criticality', 'Critical')} onClick={() => toggle('criticality', 'Critical')} />
				<Tile label="High open" value={s?.tiles.high ?? '…'} accent="var(--high)" on={tileOn('criticality', 'High')} onClick={() => toggle('criticality', 'High')} />
				<Tile label="Total current issues" value={s?.tiles.total ?? '…'} accent="var(--navy)" on={!sp.get('criticality') && !sp.get('department') && view === 'list'} onClick={() => { const p = new URLSearchParams(); p.set('view', 'list'); setSp(p); }} />
				{lookups.data?.seesUnassigned && <Tile label="Unassigned" value={s?.tiles.unassigned ?? '…'} accent="var(--pink)" on={tileOn('department', 'unassigned')} onClick={() => toggle('department', 'unassigned')} />}
				<Tile label="Needs review" value={s?.tiles.needsReview ?? '…'} accent="var(--amber)" on={view === 'review'} onClick={() => set('view', view === 'review' ? 'list' : 'review')} />
			</div>
			<div className="row" style={{ justifyContent: 'space-between', marginTop: 0 }}>
				<Tabs<View> value={view} onChange={(v) => set('view', v === 'list' ? '' : v)} tabs={[{ key: 'list', label: 'Issues' }, { key: 'bydept', label: 'By department' }, { key: 'working', label: 'Working well' }, { key: 'review', label: `Needs review${s?.tiles.needsReview ? ` (${s.tiles.needsReview})` : ''}` }]} />
				{view !== 'working' && lookups.data && <a className="btn small" href={`/api/issues/export${qs({ ...filters, section: 'current' })}`}>Export CSV</a>}
			</div>
			<Filters sp={sp} set={set} kind={view === 'working' ? 'working' : 'current'} lookups={lookups.data} />
			{view === 'working' ? <WorkingWell sp={sp} set={set} /> : (
				<>
					{view !== 'review' && (
						<Card title={<><span className="kw">Open issues</span> by department</>} tone="navy" right={<span className="muted small">Same filters as the list · click a department to filter</span>}>
							{summary.isLoading ? <Loading /> : <DeptStrip rows={s?.byDepartment || []} selected={sp.get('department') || ''} onSelect={(id) => set('department', id)} />}
						</Card>
					)}
					{view === 'review' && <p className="muted" style={{ margin: 0 }}>Issues the checks were not sure about: low confidence, a doubt from the independent checker, or a deadline not visible in the email. Approve to show them on the list, or reject them as false positives.</p>}
					<Card tone={view === 'review' ? 'amber' : 'blue'}>
						{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : view === 'bydept' ? (
							<ByDepartment items={list.data.items} onOpen={(id) => set('issue', String(id))} />
						) : (
							<>
								<IssueTable items={list.data.items} onOpen={(id) => set('issue', String(id))} selected={issueId || undefined} />
								<Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => set('page', String(p))} />
							</>
						)}
					</Card>
				</>
			)}
			{issueId && <IssueDrawer id={issueId} onClose={() => set('issue', '')} />}
		</div>
	);
}

function ByDepartment({ items, onOpen }: { items: any[]; onOpen: (id: number) => void }) {
	if (!items.length) return <Empty>No issues match</Empty>;
	const groups = new Map<string, any[]>();
	for (const i of items) groups.set(i.department, [...(groups.get(i.department) || []), i]);
	const order = [...groups.keys()].sort((a, b) => (a === 'Unassigned' ? -1 : b === 'Unassigned' ? 1 : a.localeCompare(b)));
	return (
		<div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
			{order.map((g) => (
				<div key={g}>
					<h3 style={{ color: g === 'Unassigned' ? 'var(--pink)' : undefined }}>{g} <span className="muted small">({groups.get(g)!.length})</span></h3>
					<IssueTable items={groups.get(g)!} onOpen={onOpen} />
				</div>
			))}
		</div>
	);
}

function WorkingWell({ sp, set }: { sp: URLSearchParams; set: (k: string, v: string) => void }) {
	const qc = useQueryClient();
	const params = Object.fromEntries(['department', 'type', 'mailbox', 'customer', 'vehicle', 'day', 'q'].map((k) => [k, sp.get(k)]));
	const sum = useQuery({ queryKey: ['working-summary', params], queryFn: () => api(`/api/working/summary${qs(params)}`), refetchInterval: 60_000 });
	const list = useQuery({ queryKey: ['working', params, sp.get('page')], queryFn: () => api(`/api/working${qs({ ...params, page: sp.get('page') || 1 })}`), refetchInterval: 60_000 });
	const review = useQuery({ queryKey: ['working-review'], queryFn: () => api('/api/working?verification=needs_review') });
	const decide = useMutation({ mutationFn: (x: { id: number; approve: boolean }) => api(`/api/working/${x.id}/review`, { body: { approve: x.approve } }), onSuccess: () => qc.invalidateQueries() });
	const t = sum.data?.tiles;
	return (
		<>
			<p className="muted" style={{ margin: 0 }}>What clearly went right in the same window: explicit customer thanks, on-time confirmations, issues the customer confirmed resolved, and requests handled cleanly. Neutral or merely polite emails are not counted.</p>
			<div className="tiles">
				<Tile label="Positive customer feedback" value={t?.positive ?? '…'} accent="var(--ok)" on={sp.get('type') === 'positive_feedback'} onClick={() => set('type', sp.get('type') === 'positive_feedback' ? '' : 'positive_feedback')} />
				<Tile label="SLAs met / on time" value={t?.sla_met ?? '…'} accent="var(--teal)" on={sp.get('type') === 'sla_met'} onClick={() => set('type', sp.get('type') === 'sla_met' ? '' : 'sla_met')} />
				<Tile label="Confirmed resolved by customer" value={t?.resolved ?? '…'} accent="var(--blue)" on={sp.get('type') === 'resolved_confirmed'} onClick={() => set('type', sp.get('type') === 'resolved_confirmed' ? '' : 'resolved_confirmed')} />
				<Tile label="Departments with no open Critical or High" value={t?.cleanDepartments ?? '…'} accent="var(--purple)" />
			</div>
			<div className="grid2">
				<Card title={<><span className="kw">Wins</span> by department</>} tone="ok">
					<DeptStrip rows={sum.data?.byDepartment || []} selected={sp.get('department') || ''} onSelect={(id) => set('department', id)} keys={['positive_feedback', 'sla_met', 'resolved_confirmed', 'clean_handling']} colors={{ positive_feedback: '#10a37f', sla_met: '#00D3CF', resolved_confirmed: '#4C80FF', clean_handling: '#5D2CA4' }} />
				</Card>
				<Card title={<><span className="kw">Clean</span> departments</>} tone="purple">
					{(sum.data?.cleanDepartments || []).length ? <div className="row" style={{ marginTop: 0 }}>{sum.data.cleanDepartments.map((x: any) => <span key={x.id} className="pill ok">{x.name}</span>)}</div> : <Empty>Every department has an open Critical or High issue</Empty>}
				</Card>
			</div>
			<Card tone="ok">
				{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data.items.length ? <Empty>Nothing yet in this window</Empty> : (
					<table className="tbl">
						<thead><tr><th>Type</th><th>Summary</th><th>Department</th><th>Customer</th><th>Vehicle(s)</th><th>Mailbox</th><th>Evidence</th><th /></tr></thead>
						<tbody>{list.data.items.map((w: any) => (
							<tr key={w.id}><td><span className="pill ok">{WORKING_LABEL[w.type]}</span></td><td>{w.summary}<div className="small muted">{dt(w.received_at)}</div></td><td>{w.department}</td>
								<td><Entity name={w.customer} verified={w.customer_verified} kind="customer" /></td><td><Vehicles list={w.vehicles} /></td><td className="small muted">{w.mailbox?.split('@')[0]}</td>
								<td className="small"><i>"{w.evidence_quote}"</i></td><td>{w.web_link ? <a href={w.web_link} target="_blank" rel="noreferrer">Open in Outlook</a> : null}</td></tr>))}</tbody>
					</table>)}
				{list.data && <Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => set('page', String(p))} />}
			</Card>
			{(review.data?.items || []).length > 0 && (
				<Card title="Working-well records waiting for review" tone="amber">
					<table className="tbl"><tbody>{review.data.items.map((w: any) => (
						<tr key={w.id}><td><span className="pill">{WORKING_LABEL[w.type]}</span></td><td>{w.summary}<div className="small"><i>"{w.evidence_quote}"</i></div></td><td className="nowrap">
							<button className="btn small primary" onClick={() => decide.mutate({ id: w.id, approve: true })}>Approve</button> <button className="btn small danger" onClick={() => decide.mutate({ id: w.id, approve: false })}>Reject</button></td></tr>))}</tbody></table>
				</Card>
			)}
		</>
	);
}

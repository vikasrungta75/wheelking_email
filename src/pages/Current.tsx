import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Flame, AlertTriangle, LayoutList, Inbox, Eye, ThumbsUp, Download, Clock, CheckCircle2, ShieldCheck, ExternalLink } from 'lucide-react';
import { api, qs } from '../api';
import { Card, Title, Tile, Tabs, Pager, Loading, ErrorBox, Empty } from '../components/ui';
import { Filters, IssueList, IssueTable, IssueDetail, DeptTabs, Split, useLookups, Vehicles, Entity } from '../components/issues';
import { d, dt, ago, WORKING_LABEL } from '../lib/format';

type View = 'list' | 'working' | 'review';
const FILTER_KEYS = ['department', 'criticality', 'category', 'mailbox', 'status', 'showResolved', 'customer', 'vehicle', 'owner', 'day', 'q', 'type'];

export default function Current() {
	const [sp, setSp] = useSearchParams();
	const view = (['working', 'review'].includes(sp.get('view') || '') ? sp.get('view') : 'list') as View;
	const issueId = sp.get('issue') ? Number(sp.get('issue')) : null;
	const pageNo = Number(sp.get('page') || 1);
	const set = React.useCallback((k: string, v: string) => setSp((prev) => { const p = new URLSearchParams(prev); if (v) p.set(k, v); else p.delete(k); if (k !== 'page' && k !== 'issue') p.delete('page'); return p; }, { replace: true }), [setSp]);
	const filters = Object.fromEntries(FILTER_KEYS.map((k) => [k, sp.get(k)]));
	const lookups = useLookups();
	const summary = useQuery({ queryKey: ['summary', filters], queryFn: () => api(`/api/issues/current/summary${qs(filters)}`), refetchInterval: 60_000 });
	const listParams = { ...filters, sort: sp.get('sort') || '', dir: sp.get('dir') || '', page: pageNo, pageSize: 50, ...(view === 'review' ? { verification: 'needs_review' } : {}) };
	const list = useQuery({ queryKey: ['issues', 'current', listParams], queryFn: () => api(`/api/issues/current${qs(listParams)}`), refetchInterval: 60_000, enabled: view !== 'working' });
	const s = summary.data;
	const w = s?.window;
	const lastOk = s?.lastRun?.finished_at;
	const stale = !lastOk || Date.now() - new Date(lastOk).getTime() > (s?.intervalMinutes || 15) * 3 * 60_000;
	const mbErr = (s?.mailboxes || []).some((m: any) => m.enabled && m.last_error);
	const crit = sp.get('criticality');
	const setLevel = (v: string) => { const p = new URLSearchParams(sp); p.delete('page'); p.delete('view'); if (crit === v || !v) p.delete('criticality'); else p.set('criticality', v); setSp(p, { replace: true }); };
	const sort = sp.get('sort') || 'criticality'; const dir = sp.get('dir') || (sort === 'age' ? 'desc' : 'asc');
	const sortBy = (col: string) => setSp((prev) => { const p = new URLSearchParams(prev); const nd = (p.get('sort') || 'criticality') === col ? ((p.get('dir') || 'asc') === 'asc' ? 'desc' : 'asc') : (['age', 'date'].includes(col) ? 'desc' : 'asc'); p.set('sort', col); p.set('dir', nd); p.delete('page'); return p; }, { replace: true });
	const open = React.useCallback((id: number) => set('issue', String(id)), [set]);
	const close = React.useCallback(() => set('issue', ''), [set]);
	React.useEffect(() => {
		const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement).tagName)) close(); };
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [close]);
	const L = lookups.data;
	return (
		<div className="page page-wide">
			<div className="page-h">
				<Title eyebrow="RLogistics - Email Intelligence" kw="Current" rest="issues" sub={w ? <>Emails from {w.days.length === 2 ? <>yesterday ({d(w.firstDay)}) and </> : null}today ({d(w.today)}). Older issues move to Historical at midnight.</> : ' '} />
				<div className="page-h-right">
					<div className={`health-pill ${s?.running ? 'warn' : mbErr || stale ? 'bad' : 'ok'}`} title={(s?.mailboxes || []).map((m: any) => `${m.address}: ${m.last_error || (m.paused ? 'paused' : 'ok')}`).join('\n')}>
						<span className="dot" />{s?.running ? 'Analysing now' : lastOk ? `Analysed ${ago(lastOk)}` : 'Not analysed yet'}{mbErr ? ' · mailbox error' : ''}
					</div>
					{view !== 'working' && L && <a className="btn ghost" href={`/api/issues/export${qs({ ...filters, section: 'current' })}`}><Download size={15} /> Export</a>}
				</div>
			</div>
			{summary.error && <ErrorBox error={summary.error} />}
			<div className="tiles">
				<Tile icon={<Flame size={18} />} label="Critical open" value={s?.tiles.critical ?? '…'} accent="var(--crit)" on={view === 'list' && crit === 'Critical'} onClick={() => setLevel('Critical')} />
				<Tile icon={<AlertTriangle size={18} />} label="High open" value={s?.tiles.high ?? '…'} accent="var(--high)" on={view === 'list' && crit === 'High'} onClick={() => setLevel('High')} />
				<Tile icon={<LayoutList size={18} />} label="All current issues" value={s?.tiles.total ?? '…'} accent="var(--navy)" on={view === 'list' && !crit && !sp.get('department')} onClick={() => setSp(new URLSearchParams(), { replace: true })} />
				{L?.seesUnassigned && <Tile icon={<Inbox size={18} />} label="Unassigned" value={s?.tiles.unassigned ?? '…'} accent="var(--pink)" on={sp.get('department') === 'unassigned'} onClick={() => set('department', sp.get('department') === 'unassigned' ? '' : 'unassigned')} />}
				<Tile icon={<Eye size={18} />} label="Needs review" value={s?.tiles.needsReview ?? '…'} accent="var(--amber)" on={view === 'review'} onClick={() => set('view', view === 'review' ? '' : 'review')} />
			</div>
			<div className="toolbar">
				<Tabs<View> value={view} onChange={(v) => { const p = new URLSearchParams(sp); p.delete('page'); p.delete('issue'); if (v === 'list') p.delete('view'); else p.set('view', v); setSp(p, { replace: true }); }}
					tabs={[{ key: 'list', label: <><LayoutList size={15} /> Issues</> }, { key: 'working', label: <><ThumbsUp size={15} /> Working well</> }, { key: 'review', label: <><Eye size={15} /> Needs review ({s?.tiles.needsReview ?? 0})</> }]} />
			</div>
			{view === 'working' ? <WorkingWell sp={sp} set={set} lookups={L} /> : (
				<>
					{view === 'list' && (
						<DeptTabs rows={s?.byDepartment || []} departments={L?.departments || []} seesUnassigned={L?.seesUnassigned} selected={sp.get('department') || ''} onSelect={(id) => setSp((prev) => { const p = new URLSearchParams(prev); p.delete('page'); p.delete('issue'); if (id) p.set('department', id); else p.delete('department'); return p; }, { replace: true })} />
					)}
					<Filters sp={sp} set={set} kind="current" lookups={L} hideDepartment={view === 'list'} />
					{view === 'review' && <p className="muted" style={{ margin: 0 }}>Issues the checks were not sure about: low confidence, a doubt from the independent check, or a deadline not visible in the email. Approve them to show them on the list, or reject them.</p>}
					<Split hasSelection={!!issueId}
						list={
							<div className={`list-card ${view === 'review' ? 'amber' : ''}`}>
								{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : (
									<>
										{issueId ? <IssueList items={list.data.items} onOpen={open} selected={issueId} /> : <IssueTable items={list.data.items} onOpen={open} selected={issueId} startIndex={(list.data.page - 1) * list.data.pageSize} sort={sort} dir={dir} onSort={sortBy} />}
										<Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => set('page', String(p))} />
									</>
								)}
							</div>
						}
						detail={issueId ? <IssueDetail id={issueId} onClose={close} onOpen={open} /> : null}
					/>
				</>
			)}
		</div>
	);
}

function WorkingWell({ sp, set, lookups }: { sp: URLSearchParams; set: (k: string, v: string) => void; lookups: any }) {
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
				<Tile icon={<ThumbsUp size={18} />} label="Positive customer feedback" value={t?.positive ?? '…'} accent="var(--ok)" on={sp.get('type') === 'positive_feedback'} onClick={() => set('type', sp.get('type') === 'positive_feedback' ? '' : 'positive_feedback')} />
				<Tile icon={<Clock size={18} />} label="On time / SLA met" value={t?.sla_met ?? '…'} accent="var(--teal)" on={sp.get('type') === 'sla_met'} onClick={() => set('type', sp.get('type') === 'sla_met' ? '' : 'sla_met')} />
				<Tile icon={<CheckCircle2 size={18} />} label="Confirmed resolved by customer" value={t?.resolved ?? '…'} accent="var(--blue)" on={sp.get('type') === 'resolved_confirmed'} onClick={() => set('type', sp.get('type') === 'resolved_confirmed' ? '' : 'resolved_confirmed')} />
				<Tile icon={<ShieldCheck size={18} />} label="Departments with no open Critical or High" value={t?.cleanDepartments ?? '…'} accent="var(--purple)" />
			</div>
			<DeptTabs rows={sum.data?.byDepartment || []} departments={lookups?.departments || []} seesUnassigned={lookups?.seesUnassigned} selected={sp.get('department') || ''} onSelect={(id) => set('department', id)} critKey={null} label="wins" />
			<Filters sp={sp} set={set} kind="working" lookups={lookups} hideDepartment />
			{(sum.data?.cleanDepartments || []).length > 0 && <div className="row" style={{ marginTop: 0 }}><span className="small muted">No open Critical or High:</span>{sum.data.cleanDepartments.map((x: any) => <span key={x.id} className="pill ok">{x.name}</span>)}</div>}
			<Card tone="ok">
				{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : !list.data.items.length ? <Empty>Nothing yet in this window</Empty> : (
					<div className="wins">{list.data.items.map((w: any) => (
						<div key={w.id} className={`win win-${w.type}`}>
							<span className="win-ico">{w.type === 'sla_met' ? <Clock size={17} /> : w.type === 'resolved_confirmed' ? <CheckCircle2 size={17} /> : <ThumbsUp size={17} />}</span>
							<div className="win-body">
								<div className="win-top"><b>{w.summary}</b><span className="small muted nowrap">{dt(w.received_at)}</span></div>
								<div className="win-q">"{w.evidence_quote}"</div>
								<div className="irow-meta">
									<span className="pill ok">{WORKING_LABEL[w.type]}</span>
									<span className="irow-dept">{w.department}</span>
									{w.customer && <span className="irow-cust"><Entity name={w.customer} verified={w.customer_verified} kind="customer" /></span>}
									<Vehicles list={w.vehicles} />
									{w.web_link && <a className="small" href={w.web_link} target="_blank" rel="noreferrer"><ExternalLink size={12} /> Outlook</a>}
								</div>
							</div>
						</div>))}</div>)}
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

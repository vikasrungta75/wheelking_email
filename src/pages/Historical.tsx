import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { api, qs } from '../api';
import { Title, Pager, Loading, ErrorBox } from '../components/ui';
import { Filters, IssueList, IssueDetail, DetailEmpty, Split, useLookups } from '../components/issues';
import { useMe } from '../App';

const KEYS = ['department', 'criticality', 'category', 'mailbox', 'status', 'customer', 'vehicle', 'owner', 'q', 'from', 'to'];

/** A record of everything that aged out of the current window. No charts, no analytics. */
export default function Historical() {
	const [sp, setSp] = useSearchParams();
	const me = useMe();
	const lookups = useLookups();
	const set = React.useCallback((k: string, v: string) => setSp((prev) => { const p = new URLSearchParams(prev); if (v) p.set(k, v); else p.delete(k); if (k !== 'page' && k !== 'issue') p.delete('page'); return p; }, { replace: true }), [setSp]);
	const filters = Object.fromEntries(KEYS.map((k) => [k, sp.get(k)]));
	const list = useQuery({ queryKey: ['issues', 'historical', filters, sp.get('page')], queryFn: () => api(`/api/issues/historical${qs({ ...filters, page: sp.get('page') || 1, pageSize: 50 })}`) });
	const issueId = sp.get('issue') ? Number(sp.get('issue')) : null;
	const canExport = ['admin', 'management', 'dept_head'].includes(me.user.role);
	const open = React.useCallback((id: number) => set('issue', String(id)), [set]);
	const close = React.useCallback(() => set('issue', ''), [set]);
	return (
		<div className="page page-wide">
			<div className="page-h">
				<Title eyebrow="Issue record" kw="Historical" rest="issues" sub="Issues whose email is older than the current window, with their status, owner, notes and history. Status can still be updated." />
				{canExport && <div className="page-h-right"><a className="btn ghost" href={`/api/issues/export${qs({ ...filters, section: 'historical' })}`}><Download size={15} /> Export CSV (opens in Excel)</a></div>}
			</div>
			<Filters sp={sp} set={set} kind="historical" lookups={lookups.data} />
			<Split hasSelection={!!issueId}
				list={
					<div className="list-card navy">
						{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : (
							<>
								<IssueList items={list.data.items} onOpen={open} selected={issueId} showDay />
								<Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => set('page', String(p))} />
							</>
						)}
					</div>
				}
				detail={issueId ? <IssueDetail id={issueId} onClose={close} onOpen={open} /> : <DetailEmpty count={list.data?.items.length} />}
			/>
		</div>
	);
}

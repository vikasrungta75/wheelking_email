import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Title, Pager, Loading, ErrorBox } from '../components/ui';
import { Filters, IssueTable, IssueDrawer, useLookups } from '../components/issues';
import { useMe } from '../App';

const KEYS = ['department', 'criticality', 'category', 'mailbox', 'status', 'customer', 'vehicle', 'owner', 'q', 'from', 'to'];

/** A record of everything that aged out of the current window. No charts, no analytics. */
export default function Historical() {
	const [sp, setSp] = useSearchParams();
	const me = useMe();
	const lookups = useLookups();
	const set = (k: string, v: string) => { const p = new URLSearchParams(sp); if (v) p.set(k, v); else p.delete(k); if (k !== 'page' && k !== 'issue') p.delete('page'); setSp(p, { replace: true }); };
	const filters = Object.fromEntries(KEYS.map((k) => [k, sp.get(k)]));
	const list = useQuery({ queryKey: ['issues', 'historical', filters, sp.get('page')], queryFn: () => api(`/api/issues/historical${qs({ ...filters, page: sp.get('page') || 1, pageSize: 50 })}`) });
	const issueId = sp.get('issue') ? Number(sp.get('issue')) : null;
	const canExport = ['admin', 'management', 'dept_head'].includes(me.user.role);
	return (
		<div className="page">
			<div className="page-h">
				<Title kw="Historical" rest="issues" sub="Issues whose email is older than the current window, with their status, owner, notes and history. Status can still be updated." />
				{canExport && <a className="btn" href={`/api/issues/export${qs({ ...filters, section: 'historical' })}`}>Export CSV (opens in Excel)</a>}
			</div>
			<Filters sp={sp} set={set} kind="historical" lookups={lookups.data} />
			<Card tone="navy">
				{list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} /> : (
					<>
						<IssueTable items={list.data.items} onOpen={(id) => set('issue', String(id))} showDay selected={issueId || undefined} />
						<Pager page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => set('page', String(p))} />
					</>
				)}
			</Card>
			{issueId && <IssueDrawer id={issueId} onClose={() => set('issue', '')} />}
		</div>
	);
}

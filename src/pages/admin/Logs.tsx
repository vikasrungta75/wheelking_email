import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../../api';
import { Card, Title, Tabs, Loading, ErrorBox, Pager } from '../../components/ui';
import { dt } from '../../lib/format';

type Kind = 'runs' | 'emails' | 'audit' | 'errors' | 'alerts' | 'verification';
const FILTER: Record<Kind, { key: string; label: string; options?: string[] }[]> = {
	runs: [{ key: 'status', label: 'Status', options: ['ok', 'partial', 'failed', 'running'] }, { key: 'kind', label: 'Kind', options: ['scheduled', 'manual', 'backfill', 'reanalyse'] }],
	emails: [{ key: 'status', label: 'Status', options: ['analysed', 'no_issue', 'skipped_duplicate', 'skipped_excluded', 'skipped_out_of_window', 'analysis_failed', 'needs_review'] }, { key: 'run', label: 'Run' }],
	audit: [{ key: 'action', label: 'Action' }, { key: 'actor', label: 'User' }],
	errors: [{ key: 'source', label: 'Source', options: ['graph', 'llm', 'alert', 'job', 'api', 'auth'] }, { key: 'level', label: 'Level', options: ['error', 'warn', 'info'] }],
	alerts: [{ key: 'status', label: 'Status', options: ['sent', 'failed', 'skipped'] }, { key: 'kind', label: 'Kind', options: ['critical', 'reescalation', 'high_unowned', 'metric'] }],
	verification: [{ key: 'verdict', label: 'Verdict', options: ['verified', 'needs_review', 'rejected'] }, { key: 'kind', label: 'Record', options: ['issue', 'working'] }],
};
const fmt = (k: string, v: any) => (v == null ? '' : /(_at|^at)$/.test(k) ? dt(v) : typeof v === 'object' ? JSON.stringify(v) : String(v));

export default function Logs() {
	const [kind, setKind] = useState<Kind>('runs');
	const [f, setF] = useState<Record<string, string>>({});
	const [page, setPage] = useState(1);
	const params = { ...f, page, pageSize: 50 };
	const q = useQuery({ queryKey: ['logs', kind, params], queryFn: () => api(`/api/admin/logs/${kind}${qs(params)}`) });
	const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setPage(1); };
	return (
		<div className="page">
			<div className="page-h"><Title eyebrow="Admin" kw="Logs" rest="and audit trail" sub="Retention: audit 180 days, run and error logs 30 days (Settings → Retention). The audit log cannot be edited." />
				<a className="btn" href={`/api/admin/logs/${kind}/export${qs(f)}`}>Export CSV</a></div>
			<Tabs<Kind> value={kind} onChange={(k) => { setKind(k); setF({}); setPage(1); }} tabs={[{ key: 'runs', label: 'Runs' }, { key: 'emails', label: 'Email processing' }, { key: 'audit', label: 'Audit' }, { key: 'errors', label: 'Errors' }, { key: 'alerts', label: 'Alerts sent' }, { key: 'verification', label: 'Verification' }]} />
			<div className="filters">
				{FILTER[kind].map((x) => x.options ? <select key={x.key} value={f[x.key] || ''} onChange={(e) => set(x.key, e.target.value)}><option value="">{x.label}: any</option>{x.options.map((o) => <option key={o}>{o}</option>)}</select>
					: <input key={x.key} placeholder={x.label} value={f[x.key] || ''} onChange={(e) => set(x.key, e.target.value)} />)}
				<input type="date" value={f.from || ''} onChange={(e) => set('from', e.target.value)} /><input type="date" value={f.to || ''} onChange={(e) => set('to', e.target.value)} />
				<input placeholder="Search text" value={f.q || ''} onChange={(e) => set('q', e.target.value)} />
			</div>
			<Card tone="navy">
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
					<div className="table-wrap"><table className="tbl small"><thead><tr>{q.data.cols.map((c: string) => <th key={c}>{c.replace(/_/g, ' ')}</th>)}</tr></thead>
						<tbody>{q.data.items.map((r: any) => <tr key={r.id}>{q.data.cols.map((c: string) => <td key={c} style={{ maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis' }} title={fmt(c, r[c])}>{fmt(c, r[c]).slice(0, 220)}</td>)}</tr>)}</tbody></table></div>
				)}
				{q.data && <Pager page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
			</Card>
		</div>
	);
}

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Loading, ErrorBox, Tabs } from '../components/ui';
import { dt, n } from '../lib/format';

const RULES: Record<string, string> = {
	persistent: 'Same item reported for days', spike: 'Unusual increase', silent: 'Report stopped arriving', system: 'Report robot problem', red_thread: 'Red conversation', watch_word: 'Watch-word',
	ai_red: 'Rated red by the AI', missing_run: 'Report run missing', batch_failure: 'Several reports missing', robot_down: 'Robot stopped repeatedly', error_repeat: 'Report failing again and again',
	bounce: 'Address bounces', data_quality: 'Data quality drop', person_top3: 'Person top 3 two weeks', drift: 'Slow climb over weeks', pipeline_rising: 'Billing stage rising', yard_rare: 'Rare truck out of yard',
};

export default function Alerts() {
	const [status, setStatus] = useState('open');
	const [rule, setRule] = useState('');
	const qc = useQueryClient();
	const q = useQuery({ queryKey: ['alerts', status, rule], queryFn: () => api(`/api/alerts${qs({ status, rule })}`) });
	const ack = useMutation({ mutationFn: (v: { id: number; useful: boolean | null }) => api(`/api/alerts/${v.id}/ack`, { body: { useful: v.useful } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['alerts'] }); qc.invalidateQueries({ queryKey: ['alert-count'] }); } });
	const ackAll = useMutation({ mutationFn: () => api('/api/alerts/ack-all', { body: { rule: rule || null } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['alerts'] }); qc.invalidateQueries({ queryKey: ['alert-count'] }); } });
	const counts = q.data?.counts || [];
	const judged = counts.reduce((s: number, c: any) => s + c.useful + c.not_needed, 0);
	const notNeeded = counts.reduce((s: number, c: any) => s + c.not_needed, 0);
	return (
		<div className="page">
			<div className="page-h"><h1>Alerts</h1></div>
			<p className="muted">Shown here only: the platform reads mail and never sends any. Mark each alert <b>useful</b> or <b>not needed</b>; the share not needed is the SOW target (under 1 in 10). {judged ? <b>So far {Math.round((notNeeded / judged) * 100)}% not needed ({n(judged)} judged).</b> : null}</p>
			<div className="filters">
				<Tabs value={status} onChange={setStatus} tabs={[{ key: 'open', label: 'Open' }, { key: 'done', label: 'Dealt with' }, { key: 'all', label: 'All' }]} />
				<select value={rule} onChange={(e) => setRule(e.target.value)}><option value="">All kinds</option>{Object.entries(RULES).map(([k, v]) => <option key={k} value={k}>{v} ({counts.find((c: any) => c.rule === k)?.open || 0})</option>)}</select>
				{status === 'open' && <button className="btn" onClick={() => confirm('Mark every open alert shown as dealt with?') && ackAll.mutate()}>Mark all as dealt with</button>}
			</div>
			<Card>
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data.alerts.length ? <div className="empty">No alerts</div> : (
					<table className="tbl">
						<thead><tr><th></th><th>Alert</th><th>Kind</th><th>Raised</th><th>{status === 'open' ? 'Mark' : 'Outcome'}</th></tr></thead>
						<tbody>{q.data.alerts.map((a: any) => (
							<tr key={a.id}>
								<td><span className={`dot ${a.severity}`} /></td>
								<td>{a.link ? <Link to={a.link}><b>{a.title}</b></Link> : <b>{a.title}</b>}<div className="small muted">{a.detail}</div></td>
								<td className="small">{RULES[a.rule] || a.rule}</td><td className="small">{dt(a.created_at)}</td>
								<td className="nowrap">{a.acknowledged_at ? <span className="small">{a.useful === true ? 'useful' : a.useful === false ? 'not needed' : 'seen'} · {a.acknowledged_by}</span> : (
									<><button className="btn small" onClick={() => ack.mutate({ id: a.id, useful: true })}>Useful</button> <button className="btn small" onClick={() => ack.mutate({ id: a.id, useful: false })}>Not needed</button></>)}</td>
							</tr>))}</tbody>
					</table>)}
			</Card>
		</div>
	);
}

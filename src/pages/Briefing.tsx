import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Card, Loading, ErrorBox, useRange } from '../components/ui';
import { Markdown } from '../lib/md';
import { d, dt, addDays } from '../lib/format';
import { useMe } from '../App';

export default function Briefing() {
	const qc = useQueryClient();
	const me = useMe();
	const { latest } = useRange();
	const q = useQuery({ queryKey: ['digests'], queryFn: () => api('/api/digests') });
	const [sel, setSel] = useState<string | null>(null);
	const [day, setDay] = useState('');
	const run = useMutation({ mutationFn: (dday: string) => api('/api/digests/run', { body: { day: dday } }), onSuccess: (r: any) => { qc.invalidateQueries({ queryKey: ['digests'] }); setSel(r.day); } });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const list = q.data;
	const cur = list.find((x: any) => x.day === sel) || list[0];
	return (
		<div className="page">
			<div className="page-h"><h1><span className="kw">Daily</span> briefing</h1>
				{me.user.role === 'admin' && <div className="row">
					<input type="date" value={day || addDays(latest, -1)} max={latest} onChange={(e) => setDay(e.target.value)} />
					<button className="btn primary" disabled={run.isPending} onClick={() => run.mutate(day || addDays(latest, -1))}>{run.isPending ? 'Writing…' : 'Write briefing for this day'}</button>
				</div>}
			</div>
			<p className="muted">One page each morning instead of hundreds of alert emails: what to focus on today, what got worse or better against the previous 14 days, what is still open, the repeat offenders and the customers at risk. The figures are computed; the AI picks the focus and writes them up.</p>
			<ErrorBox error={run.error} />
			<div className="grid2 wide-right">
				<Card title="Days">
					{!list.length && <div className="empty">None yet</div>}
					<ul className="daylist">{list.map((x: any) => <li key={x.day} className={cur?.day === x.day ? 'on' : ''} onClick={() => setSel(x.day)}>{d(x.day)}<small>{x.model}</small></li>)}</ul>
				</Card>
				{cur ? (
					<Card title={`Briefing for ${d(cur.day)}`} right={<small className="muted">{cur.model} · {dt(cur.created_at)}</small>}>
						<Markdown text={cur.narrative} />
						<details><summary className="small muted">Figures used</summary><pre className="body small">{JSON.stringify(cur.stats, null, 1)}</pre></details>
					</Card>) : <Card><div className="empty">No briefing yet</div></Card>}
			</div>
		</div>
	);
}

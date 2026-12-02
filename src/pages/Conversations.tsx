import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, RangeBar, useRange, Loading, ErrorBox, Rag } from '../components/ui';
import { n, dt } from '../lib/format';

export default function Conversations() {
	const { from, to } = useRange();
	const [sp, setSp] = useSearchParams();
	const nav = useNavigate();
	const set = (k: string, v: string) => { const p = new URLSearchParams(sp); if (v) p.set(k, v); else p.delete(k); setSp(p, { replace: true }); };
	const [find, setFind] = useState(sp.get('q') || '');
	const params = { from, to, rag: sp.get('rag'), topic: sp.get('topic'), state: sp.get('state'), q: sp.get('q') };
	const q = useQuery({ queryKey: ['conversations', params], queryFn: () => api(`/api/conversations${qs(params)}`) });
	return (
		<div className="page">
			<div className="page-h"><h1>Conversations</h1><RangeBar /></div>
			<p className="muted">Email written by people (not system reports), grouped into conversations. The AI summarises each one and rates it red, amber or green with the reason; correct it on the conversation and the correction is kept.</p>
			<div className="filters">
				{['', 'red', 'amber', 'green', 'pending'].map((r) => <button key={r} className={`chip ${(sp.get('rag') || '') === r ? 'on' : ''}`} onClick={() => set('rag', r)}>{r ? <Rag v={r} /> : 'All'}</button>)}
				<select value={sp.get('topic') || ''} onChange={(e) => set('topic', e.target.value)}><option value="">All topics</option>{(q.data?.topics || []).map((t: string) => <option key={t}>{t}</option>)}</select>
				<select value={sp.get('state') || ''} onChange={(e) => set('state', e.target.value)}><option value="">Any customer state</option>{['dissatisfied', 'at_risk', 'neutral', 'satisfied'].map((s) => <option key={s}>{s}</option>)}</select>
				<form onSubmit={(e) => { e.preventDefault(); set('q', find); }}><input placeholder="Search subject, summary, text" value={find} onChange={(e) => setFind(e.target.value)} /></form>
				<a className="btn" href={`/api/conversations.csv${qs({ from, to })}`}>Download CSV</a>
			</div>
			<Card>
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : q.data.conversations.length === 0 ? (
					<div className="empty">No conversations in this period. The sample emails were all system reports from reports@; conversations appear when people's email is read from the wheelking_email_scope@ mailbox.</div>
				) : (
					<table className="tbl">
						<thead><tr><th>RAG</th><th>Subject</th><th>With</th><th>Topic</th><th>Summary</th><th className="num">Msgs</th><th className="num">Actions</th><th>Last</th></tr></thead>
						<tbody>{q.data.conversations.map((t: any) => (
							<tr key={t.id} className="click" onClick={() => nav(`/conversations/${t.id}`)}>
								<td><Rag v={t.needs_analysis && !t.rag ? 'pending' : t.rag} />{t.reviewed ? <small title="reviewed"> ✓</small> : null}</td>
								<td><b>{t.subject}</b></td><td className="small">{t.external_party || 'internal'}</td><td className="small">{t.topic || ''}</td>
								<td className="small clamp">{t.summary || ''}</td><td className="num">{t.message_count}</td><td className="num">{t.open_actions || ''}</td><td className="small">{dt(t.last_at)}</td>
							</tr>))}</tbody>
					</table>)}
				{q.data && <div className="muted small">{n(q.data.conversations.length)} conversations</div>}
			</Card>
		</div>
	);
}

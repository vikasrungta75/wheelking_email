import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Card, Loading, ErrorBox, Rag } from '../components/ui';
import { dt, d } from '../lib/format';

export default function ConversationDetail() {
	const { id } = useParams();
	const qc = useQueryClient();
	const q = useQuery({ queryKey: ['conversation', id], queryFn: () => api(`/api/conversations/${id}`) });
	const [rag, setRag] = useState('');
	const [topic, setTopic] = useState('');
	const review = useMutation({ mutationFn: () => api(`/api/conversations/${id}/review`, { body: { rag: rag || null, topic: topic || null } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['conversation', id] }) });
	const again = useMutation({ mutationFn: () => api(`/api/conversations/${id}/reanalyse`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['conversation', id] }) });
	const act = useMutation({ mutationFn: (a: any) => api(`/api/actions/${a.id}`, { body: { status: a.status === 'done' ? 'open' : 'done' } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['conversation', id] }) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const t = q.data;
	const a = t.analysis || {};
	return (
		<div className="page">
			<div className="page-h"><div><Link to="/conversations" className="muted">← Conversations</Link><h1>{t.subject}</h1></div></div>
			<div className="grid2 wide-left">
				<div>
					{t.messages.map((m: any) => (
						<Card key={m.id} title={<>{m.from_name || m.from_addr} <small className="muted">{m.from_name ? m.from_addr : ''}</small></>} right={<small>{dt(m.sent_at)} · {m.folder}</small>}>
							<div className="small muted">To: {m.to_addrs}{m.cc_addrs ? ` · Cc: ${m.cc_addrs}` : ''}{m.attachment_names ? ` · Attachments: ${m.attachment_names}` : ''}</div>
							<pre className="body">{m.body_text}</pre>
						</Card>))}
				</div>
				<div>
					<Card title="Analysis" right={<button className="btn" disabled={again.isPending} onClick={() => again.mutate()}>{again.isPending ? 'Analysing…' : 'Analyse again'}</button>}>
						<p><Rag v={t.reviewed_rag || t.rag} /> {t.rag_reason}</p>
						<p>{t.summary}</p>
						<dl className="kv">
							<dt>With</dt><dd>{t.external_party || 'internal'}{a.party_type ? ` (${a.party_type})` : ''}</dd>
							<dt>Topic</dt><dd>{t.reviewed_topic || t.topic}{(t.tags || []).length ? ` · ${t.tags.join(', ')}` : ''}</dd>
							<dt>Sentiment</dt><dd>{t.sentiment} · customer {t.customer_state}</dd>
							{a.urgency && <><dt>Urgency</dt><dd>{a.urgency}</dd></>}
							{a.awaiting && <><dt>Waiting on</dt><dd>{a.awaiting === 'us' ? 'Wheel King' : a.awaiting === 'them' ? 'the other party' : 'nobody'}</dd></>}
							{a.entities && Object.entries(a.entities).filter(([, v]: any) => v?.length).map(([k, v]: any) => <React.Fragment key={k}><dt>{k.replace('_', ' ')}</dt><dd>{v.join(', ')}</dd></React.Fragment>)}
							<dt>By</dt><dd className="small">{t.model} · {dt(t.analysed_at)}</dd>
						</dl>
					</Card>
					<Card title="Action items">
						{t.actions.length ? <ul className="actions">{t.actions.map((x: any) => (
							<li key={x.id} className={x.status}><label><input type="checkbox" checked={x.status === 'done'} onChange={() => act.mutate(x)} /> {x.description}</label>
								<small className="muted">{[x.owner, x.due_date && `due ${d(x.due_date)}`, x.is_commitment && 'commitment'].filter(Boolean).join(' · ')}</small></li>))}</ul> : <div className="empty">None</div>}
					</Card>
					<Card title="Correct the analysis">
						<p className="small muted">Corrections are kept and counted in the monthly accuracy report.</p>
						<div className="row">
							<select value={rag} onChange={(e) => setRag(e.target.value)}><option value="">RAG as analysed</option><option value="red">red</option><option value="amber">amber</option><option value="green">green</option></select>
							<select value={topic} onChange={(e) => setTopic(e.target.value)}><option value="">Topic as analysed</option>{t.topics.map((x: string) => <option key={x}>{x}</option>)}</select>
							<button className="btn primary" onClick={() => review.mutate()} disabled={review.isPending}>Save</button>
						</div>
						{t.reviewed_by && <p className="small muted">Reviewed by {t.reviewed_by}, {dt(t.reviewed_at)}</p>}
					</Card>
				</div>
			</div>
		</div>
	);
}

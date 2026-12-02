import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Card, Loading, ErrorBox, CellsTable, Rag } from '../components/ui';
import { useMe } from '../App';
import { dt } from '../lib/format';

export default function Message() {
	const { id } = useParams();
	const q = useQuery({ queryKey: ['message', id], queryFn: () => api(`/api/messages/${id}`) });
	const qc = useQueryClient();
	const me = useMe();
	const read = useMutation({ mutationFn: () => api(`/api/messages/${id}/read`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['message', id] }) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const m = q.data;
	return (
		<div className="page">
			<div className="page-h"><div>{m.family_key ? <Link className="muted" to={`/reports/${encodeURIComponent(m.family_key)}`}>← {m.family_name}</Link> : m.thread_id ? <Link className="muted" to={`/conversations/${m.thread_id}`}>← Conversation</Link> : null}<h1>{m.subject}</h1></div></div>
			<Card>
				<dl className="kv">
					<dt>Sent</dt><dd>{dt(m.sent_at)}</dd><dt>Mailbox</dt><dd>{m.mailbox} · {m.folder}</dd><dt>From</dt><dd>{m.from_name} {m.from_addr}</dd>
					<dt>To</dt><dd className="small">{m.to_addrs}</dd>{m.cc_addrs && <><dt>Cc</dt><dd className="small">{m.cc_addrs}</dd></>}
					{m.team && <><dt>Team</dt><dd>{m.team}{m.division ? ` · ${m.division}` : ''}</dd></>}{m.person && <><dt>Person</dt><dd>{m.person}</dd></>}
					{m.attachment_names && <><dt>Attachments</dt><dd>{m.attachment_names}</dd></>}
				</dl>
			</Card>
			{m.family_key && <Card title="What the AI read" right={me.user.role === 'admin' && !m.purged_at && <button className="btn small" disabled={read.isPending} onClick={() => read.mutate()}>{read.isPending ? 'Reading…' : m.ai_reading ? 'Read again' : 'Read with the AI now'}</button>}>
				{m.ai_reading && !m.ai_reading.error ? (
					<>
						<p><Rag v={m.ai_reading.severity} /> <b>{m.ai_reading.summary}</b></p>
						<p className="small muted">{m.ai_reading.severity_reason}</p>
						{m.ai_reading.notable?.length > 0 && <><h4>Stands out</h4><ul className="small">{m.ai_reading.notable.map((x: any, i: number) => <li key={i}><b>{x.item}</b>: {x.why}</li>)}</ul></>}
						{m.ai_reading.data_errors?.length > 0 && <><h4>Errors in the data</h4><ul className="small">{m.ai_reading.data_errors.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>}
						<p className="small muted">{m.ai_status === 'cached' ? 'Same email as one read earlier: reading reused. ' : ''}{m.ai_model} · {dt(m.ai_read_at)} · the AI counted {m.ai_reading.lines_found} line(s), the rules {m.row_count}</p>
					</>) : <p className="small muted">{m.ai_status === 'pending' ? 'Waiting for the AI (it reads new report emails every few minutes).' : m.ai_status === 'failed' ? `The AI could not read it: ${m.ai_reading?.error || ''}` : m.ai_status === 'skipped' ? 'Left to the rules (older than the AI read-back window in Settings → AI, or AI reading is off for this report).' : 'Not read by the AI.'}</p>}
				<ErrorBox error={read.error} />
			</Card>}
			{m.purged_at && <div className="warn-box">The content of this email was removed from the app on {dt(m.purged_at)} (emails are kept for at most 90 days). What was analysed from it is kept.</div>}
			{m.rows.length > 0 && <Card title={`Table (${m.rows.length} lines)`}><CellsTable rows={m.rows} max={500} /></Card>}
			{!m.purged_at && <Card title="Text"><pre className="body">{m.body_text}</pre></Card>}
		</div>
	);
}

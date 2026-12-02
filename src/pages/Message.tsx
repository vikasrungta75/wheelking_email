import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { Card, Loading, ErrorBox, CellsTable } from '../components/ui';
import { dt } from '../lib/format';

export default function Message() {
	const { id } = useParams();
	const q = useQuery({ queryKey: ['message', id], queryFn: () => api(`/api/messages/${id}`) });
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
			{m.rows.length > 0 && <Card title={`Table (${m.rows.length} lines)`}><CellsTable rows={m.rows} max={500} /></Card>}
			<Card title="Text"><pre className="body">{m.body_text}</pre></Card>
		</div>
	);
}

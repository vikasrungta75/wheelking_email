import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Card, Title, Loading, ErrorBox, DataTable } from '../../components/ui';
import { dt, ago, n } from '../../lib/format';

export default function Operations() {
	const qc = useQueryClient();
	const h = useQuery({ queryKey: ['health'], queryFn: () => api('/api/admin/health'), refetchInterval: 15_000 });
	const runs = useQuery({ queryKey: ['runs'], queryFn: () => api('/api/admin/logs/runs?pageSize=15'), refetchInterval: 15_000 });
	const [bf, setBf] = useState({ from: '', to: '', mailboxId: '' });
	const [emailId, setEmailId] = useState('');
	const refresh = () => qc.invalidateQueries();
	const run = useMutation({ mutationFn: (mailboxId?: number) => api('/api/admin/run', { body: { mailboxId } }), onSuccess: refresh });
	const mb = useMutation({ mutationFn: (x: { id: number; paused: boolean }) => api(`/api/admin/mailboxes/${x.id}`, { method: 'PATCH', body: { paused: x.paused } }), onSuccess: refresh });
	const backfill = useMutation({ mutationFn: () => api('/api/admin/backfill', { body: { from: bf.from, to: bf.to, mailboxId: bf.mailboxId || undefined } }), onSuccess: refresh });
	const re = useMutation({ mutationFn: () => api(`/api/admin/emails/${emailId}/reanalyse`, { body: {} }), onSuccess: refresh });
	const resume = useMutation({ mutationFn: () => api('/api/admin/ai/clear-pause', { body: {} }), onSuccess: refresh });
	const d = h.data;
	const cost = (d?.usage || []).reduce((s: number, u: any) => s + u.cost, 0);
	return (
		<div className="page">
			<div className="page-h"><Title small kw="Status" rest="and run health" sub={d ? `Mail source: ${d.source === 'demo' ? 'synthetic demo emails' : d.source === 'csv-import' ? 'CSV import' : 'Microsoft 365'}` : ''} />
				<button className="btn pink" disabled={run.isPending} onClick={() => run.mutate(undefined)}>{run.isPending ? 'Running…' : 'Run now'}</button></div>
			<ErrorBox error={run.error} />
			{run.data && <Card tone="ok"><b>Run {run.data.runId}: {run.data.status}.</b> <span className="small">{Object.entries(run.data.stats).map(([k, v]) => `${k.replace(/_/g, ' ')} ${v}`).join(' · ')}</span></Card>}
			{h.isLoading ? <Loading /> : (
				<div className="grid3">
					<Card title="Microsoft 365" tone="blue">
						<dl className="kv">
							<dt>Connection</dt><dd>{d.graph.configured ? <span className="ok">configured</span> : <span className="status-open">not set up</span>}</dd>
							<dt>Last good call</dt><dd>{ago(d.graph.lastOkAt)}</dd>
							<dt>Token expires</dt><dd>{dt(d.graph.tokenExpiresAt)}</dd>
							<dt>Throttling</dt><dd>{d.graph.throttleCount ? `${d.graph.throttleCount} times, last until ${dt(d.graph.throttledUntil)}` : 'none'}</dd>
							{d.graph.lastError && <><dt>Last error</dt><dd className="small status-open">{d.graph.lastError}</dd></>}
						</dl>
					</Card>
					<Card title="AI" tone="purple">
						<dl className="kv"><dt>Main</dt><dd>{d.ai.provider} · {d.ai.model} {d.ai.pausedUntil ? <span className="status-open">paused until {dt(d.ai.pausedUntil)}</span> : <span className="ok">available</span>}</dd>
							{d.ai.reason && <><dt>Reason</dt><dd className="small">{d.ai.reason}</dd></>}
							<dt>Fallback</dt><dd>{d.ai.fallbackProvider === 'none' ? 'none' : <>{d.ai.fallbackProvider} · {d.ai.fallbackModel} {d.ai.fallbackPausedUntil ? <span className="status-open">paused until {dt(d.ai.fallbackPausedUntil)}</span> : <span className="ok">ready</span>}</>}</dd>
							{d.ai.fallbackReason && <><dt>Reason</dt><dd className="small">{d.ai.fallbackReason}</dd></>}
							{d.ai.lastFallback && <><dt>Last used fallback</dt><dd className="small">{dt(d.ai.lastFallback.at)}: {d.ai.lastFallback.reason}</dd></>}
							<dt>Cost, 30 days</dt><dd>US$ {cost.toFixed(2)}</dd></dl>
						{(d.ai.pausedUntil || d.ai.fallbackPausedUntil) && <button className="btn small" onClick={() => resume.mutate()}>Resume now</button>}
					</Card>
					<Card title="Backfill and re-analyse" tone="amber">
						<p className="small muted" style={{ marginTop: 0 }}>Backfilled issues go to Historical only; they never appear on Current and send no alerts.</p>
						<div className="row"><input type="date" value={bf.from} onChange={(e) => setBf({ ...bf, from: e.target.value })} /><input type="date" value={bf.to} onChange={(e) => setBf({ ...bf, to: e.target.value })} />
							<select value={bf.mailboxId} onChange={(e) => setBf({ ...bf, mailboxId: e.target.value })}><option value="">All mailboxes</option>{d.mailboxes.map((m: any) => <option key={m.id} value={m.id}>{m.address}</option>)}</select>
							<button className="btn" disabled={!bf.from || !bf.to || backfill.isPending} onClick={() => backfill.mutate()}>{backfill.isPending ? 'Running…' : 'Backfill'}</button></div>
						<div className="row"><input placeholder="Email ID (from the email log)" value={emailId} onChange={(e) => setEmailId(e.target.value.replace(/\D/g, ''))} /><button className="btn" disabled={!emailId} onClick={() => re.mutate()}>Re-analyse</button></div>
						<ErrorBox error={backfill.error || re.error} />{re.data && <div className="small ok">{JSON.stringify(re.data)}</div>}
					</Card>
				</div>
			)}
			<ImportCard />
			{d && <Card title="Mailboxes" tone="navy">
				<table className="tbl"><thead><tr><th>Mailbox</th><th>State</th><th className="num">Emails seen</th><th>Last run</th><th>Last success</th><th>Error</th><th /></tr></thead>
					<tbody>{d.mailboxes.map((m: any) => (
						<tr key={m.id} className={m.enabled ? '' : 'dim'}><td><b>{m.address}</b></td><td>{!m.enabled ? 'disabled' : m.paused ? <span className="pill warn">paused</span> : d.running.includes(m.id) ? <span className="pill info">running</span> : <span className="pill ok">active</span>}</td>
							<td className="num">{n(m.emails)}</td><td>{ago(m.last_run_at)}</td><td>{ago(m.last_success_at)}</td><td className="small status-open">{m.last_error || ''}</td>
							<td className="nowrap">{m.enabled && <><button className="btn small" onClick={() => mb.mutate({ id: m.id, paused: !m.paused })}>{m.paused ? 'Resume' : 'Pause'}</button> <button className="btn small" onClick={() => run.mutate(m.id)}>Run this one</button></>}</td></tr>))}</tbody></table>
			</Card>}
			<Card title="Recent runs" tone="blue">
				{runs.isLoading ? <Loading /> : <DataTable rows={runs.data.items} rowKey={(r: any) => r.id} initialSort="id" initialDir="desc"
					cols={[
						{ key: 'id', label: 'Run', num: true },
						{ key: 'kind', label: 'Kind' },
						{ key: 'started_at', label: 'Started', value: (r: any) => r.started_at, render: (r: any) => dt(r.started_at) },
						{ key: 'status', label: 'Status', render: (r: any) => r.status === 'ok' ? <span className="ok">ok</span> : <span className="status-open" title={r.error}>{r.status}</span> },
						{ key: 'fetched', label: 'Fetched', num: true, value: (r: any) => r.stats?.fetched || 0 },
						{ key: 'new', label: 'New', num: true, value: (r: any) => r.stats?.new || 0 },
						{ key: 'issues', label: 'Issues new / upd', value: (r: any) => `${r.stats?.issues_created || 0} / ${r.stats?.issues_updated || 0}` },
						{ key: 'failed', label: 'Failed', num: true, value: (r: any) => r.stats?.failed || 0 },
						{ key: 'cost', label: 'Cost', num: true, value: (r: any) => Number(r.cost), render: (r: any) => `$${Number(r.cost).toFixed(3)}` },
					]} />}
			</Card>
			{d && <Card title="AI usage and cost by day and mailbox (30 days)" tone="purple">
				<DataTable rows={d.usage} initialSort="day" initialDir="desc" rowKey={(r: any, i: number) => i}
					cols={[
						{ key: 'day', label: 'Day' }, { key: 'mailbox', label: 'Mailbox' }, { key: 'model', label: 'Model' },
						{ key: 'calls', label: 'Calls', num: true }, { key: 'tokens_in', label: 'Tokens in', num: true, render: (r: any) => n(r.tokens_in) }, { key: 'tokens_out', label: 'Tokens out', num: true, render: (r: any) => n(r.tokens_out) },
						{ key: 'cost', label: 'Cost (US$)', num: true, render: (r: any) => r.cost.toFixed(4) },
					]} />
			</Card>}
		</div>
	);
}

/** Import 12 months of historical email from the CSV exports, to seed the knowledge base and the trend. */
function ImportCard() {
	const qc = useQueryClient();
	const [picked, setPicked] = useState<Record<string, boolean>>({});
	const [provider, setProvider] = useState<'configured' | 'offline'>('configured');
	const [range, setRange] = useState({ from: '', to: '' });
	const files = useQuery({ queryKey: ['import-files'], queryFn: () => api('/api/admin/import/files') });
	const status = useQuery({ queryKey: ['import-status'], queryFn: () => api('/api/admin/import/status'), refetchInterval: (q: any) => (q.state.data?.running ? 1500 : false) });
	const start = useMutation({ mutationFn: () => api('/api/admin/import', { body: { files: Object.keys(picked).filter((f) => picked[f]), provider, from: range.from || undefined, to: range.to || undefined } }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['import-status'] }); qc.invalidateQueries({ queryKey: ['import-files'] }); } });
	const stop = useMutation({ mutationFn: () => api('/api/admin/import/stop', { body: {} }), onSuccess: () => qc.invalidateQueries({ queryKey: ['import-status'] }) });
	const job = status.data?.running ? status.data : files.data?.job;
	const list = files.data?.files || [];
	const chosen = Object.keys(picked).filter((f) => picked[f]);
	return (
		<Card title="Import historical email (CSV)" tone="teal">
			<p className="small muted" style={{ marginTop: 0 }}>Analyses past email into Historical issues to build the knowledge base and the Performance Matrix trend. Nothing goes to Current and no alerts are sent. Idempotent and resumable — run it again to continue or to add more files. Put your CSV exports in the import folder: <code>{files.data?.dir || 'import'}</code>.</p>
			{job?.running ? (
				<div>
					<div className="row" style={{ marginTop: 0 }}><b>Importing…</b> <span className="small muted">{n(job.done)} of {n(job.total)}</span><button className="btn small danger" onClick={() => stop.mutate()}>Stop</button></div>
					<div className="progress"><i style={{ width: `${job.total ? Math.round((job.done / job.total) * 100) : 0}%` }} /></div>
				</div>
			) : (
				<>
					{!list.length ? <div className="empty">No CSV files in the import folder yet. Copy your export files there, then refresh.</div> : (
						<table className="tbl small"><thead><tr><th /><th>File</th><th className="num">Size</th></tr></thead>
							<tbody>{list.map((f: any) => (
								<tr key={f.name}><td><input type="checkbox" checked={!!picked[f.name]} onChange={(e) => setPicked({ ...picked, [f.name]: e.target.checked })} /></td><td>{f.name}</td><td className="num">{(f.size / 1e6).toFixed(1)} MB</td></tr>))}</tbody></table>
					)}
					<div className="row">
						<label className="inline small">Analyse with
							<select value={provider} onChange={(e) => setProvider(e.target.value as any)}><option value="configured">the configured model (best quality)</option><option value="offline">rules only (fast, free first pass)</option></select>
						</label>
						<input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} title="From (optional)" />
						<input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} title="To (optional)" />
						<button className="btn pink" disabled={!chosen.length || start.isPending} onClick={() => start.mutate()}>{start.isPending ? 'Starting…' : `Import ${chosen.length || ''} file${chosen.length === 1 ? '' : 's'}`}</button>
						<button className="btn small" onClick={() => files.refetch()}>Refresh files</button>
					</div>
				</>
			)}
			{job && !job.running && job.note && <div className="small ok" style={{ marginTop: 8 }}>{job.note}</div>}
			<ErrorBox error={start.error} />
		</Card>
	);
}

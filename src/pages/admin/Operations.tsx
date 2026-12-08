import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Card, Title, Loading, ErrorBox } from '../../components/ui';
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
			<div className="page-h"><Title eyebrow="Admin" kw="Operations" rest="and run health" sub={d ? `Mail source: ${d.source === 'demo' ? 'synthetic demo emails' : 'Microsoft 365'}` : ''} />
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
			{d && <Card title="Mailboxes" tone="navy">
				<table className="tbl"><thead><tr><th>Mailbox</th><th>State</th><th className="num">Emails seen</th><th>Last run</th><th>Last success</th><th>Error</th><th /></tr></thead>
					<tbody>{d.mailboxes.map((m: any) => (
						<tr key={m.id} className={m.enabled ? '' : 'dim'}><td><b>{m.address}</b></td><td>{!m.enabled ? 'disabled' : m.paused ? <span className="pill warn">paused</span> : d.running.includes(m.id) ? <span className="pill info">running</span> : <span className="pill ok">active</span>}</td>
							<td className="num">{n(m.emails)}</td><td>{ago(m.last_run_at)}</td><td>{ago(m.last_success_at)}</td><td className="small status-open">{m.last_error || ''}</td>
							<td className="nowrap">{m.enabled && <><button className="btn small" onClick={() => mb.mutate({ id: m.id, paused: !m.paused })}>{m.paused ? 'Resume' : 'Pause'}</button> <button className="btn small" onClick={() => run.mutate(m.id)}>Run this one</button></>}</td></tr>))}</tbody></table>
			</Card>}
			<Card title="Recent runs" tone="blue">
				{runs.isLoading ? <Loading /> : <table className="tbl small"><thead><tr><th>Run</th><th>Kind</th><th>Started</th><th>Status</th><th>Fetched / new</th><th>Skipped</th><th>Analysed / no issue / failed</th><th>Issues new / updated</th><th>Tokens</th><th>Cost</th></tr></thead>
					<tbody>{runs.data.items.map((r: any) => { const s = r.stats || {}; return (
						<tr key={r.id}><td>{r.id}</td><td>{r.kind}</td><td>{dt(r.started_at)}</td><td>{r.status === 'ok' ? <span className="ok">ok</span> : <span className="status-open" title={r.error}>{r.status}</span>}</td>
							<td>{s.fetched ?? '—'} / {s.new ?? '—'}</td><td title="duplicate / excluded / out of window">{s.skipped_duplicate ?? 0} / {s.skipped_excluded ?? 0} / {s.skipped_out_of_window ?? 0}</td>
							<td>{s.analysed ?? 0} / {s.no_issue ?? 0} / {s.failed ?? 0}</td><td>{s.issues_created ?? 0} / {s.issues_updated ?? 0}</td><td>{n(r.tokens_in)} / {n(r.tokens_out)}</td><td>${Number(r.cost).toFixed(3)}</td></tr>); })}</tbody></table>}
			</Card>
			{d && <Card title="AI usage and cost by day and mailbox (30 days)" tone="purple">
				<table className="tbl small"><thead><tr><th>Day</th><th>Mailbox</th><th>Model</th><th className="num">Calls</th><th className="num">Tokens in</th><th className="num">Tokens out</th><th className="num">Cost (US$)</th></tr></thead>
					<tbody>{d.usage.map((u: any, k: number) => <tr key={k}><td>{u.day}</td><td>{u.mailbox}</td><td>{u.model}</td><td className="num">{n(u.calls)}</td><td className="num">{n(u.tokens_in)}</td><td className="num">{n(u.tokens_out)}</td><td className="num">{u.cost.toFixed(4)}</td></tr>)}</tbody></table>
			</Card>}
		</div>
	);
}

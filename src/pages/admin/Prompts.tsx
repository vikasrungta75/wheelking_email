import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Card, Title, Tabs, Loading, ErrorBox, Level } from '../../components/ui';
import { dt, pct } from '../../lib/format';

/** Versioned prompts: edit as a draft, test on a sample email, evaluate on the golden set against the live version, publish or roll back. */
export default function Prompts({ embedded }: { embedded?: boolean }) {
	const qc = useQueryClient();
	const [name, setName] = useState<'extractor' | 'critic'>('extractor');
	const list = useQuery({ queryKey: ['prompts'], queryFn: () => api('/api/prompts') });
	const evalStatus = useQuery({ queryKey: ['eval-status'], queryFn: () => api('/api/prompts/eval-status'), refetchInterval: (q) => (q.state.data?.running ? 2000 : false) });
	const versions = (list.data || []).filter((p: any) => p.name === name);
	const live = versions.find((p: any) => p.status === 'live');
	const [sel, setSel] = useState<any>(null);
	const [body, setBody] = useState('');
	const [note, setNote] = useState('');
	const [sample, setSample] = useState({ subject: '', from: 'customer@example.com', body: '' });
	const [preview, setPreview] = useState(false);
	useEffect(() => { const v = sel ? versions.find((p: any) => p.id === sel) : live; if (v) setBody(v.body); }, [sel, live?.id, name]);
	const cur = versions.find((p: any) => p.id === sel) || live;
	const refresh = () => { qc.invalidateQueries({ queryKey: ['prompts'] }); qc.invalidateQueries({ queryKey: ['eval-status'] }); };
	const draft = useMutation({ mutationFn: () => api('/api/prompts', { body: { name, body, note } }), onSuccess: (r: any) => { setSel(r.id); setNote(''); refresh(); } });
	const publish = useMutation({ mutationFn: (id: number) => api(`/api/prompts/${id}/publish`, { body: {} }), onSuccess: refresh });
	const evaluate = useMutation({ mutationFn: (id: number) => api(`/api/prompts/${id}/eval`, { body: {} }), onSuccess: refresh });
	const test = useMutation({ mutationFn: () => api('/api/prompts/test', { body: { promptId: cur?.id, ...sample } }) });
	const prev = useQuery({ queryKey: ['prompt-preview', name], queryFn: () => api(`/api/prompts/preview/${name}`), enabled: preview });
	const E = ({ e }: { e: any }) => e ? <span className="small">precision {pct(e.precision)} · recall {pct(e.recall)} · criticality {pct(e.criticalityAccuracy)} · evidence {pct(e.evidenceMatchRate)} · {e.cases} cases{e.failures ? ` · ${e.failures} failed` : ''}</span> : <span className="small muted">not evaluated</span>;
	if (list.isLoading) return <Loading />;
	return (
		<div className={embedded ? 'subpage' : 'page'}>
			{!embedded && <Title small kw="Prompts" rest="and evaluation" sub="Placeholders such as {{criticality}}, {{categories}}, {{departments}}, {{glossary}} and {{sops}} are filled from Settings and the knowledge base on every call. Approved few-shot examples are added automatically." />}
			<Tabs value={name} onChange={(v) => { setName(v); setSel(null); }} tabs={[{ key: 'extractor', label: 'Extractor' }, { key: 'critic', label: 'Verification critic' }]} />
			<div style={{ display: 'grid', gridTemplateColumns: '300px 1fr', gap: 18, alignItems: 'start' }}>
				<Card title="Versions" tone="navy">
					{versions.map((p: any) => (
						<div key={p.id} className={`card ${cur?.id === p.id ? 'blue' : 'navy'}`} style={{ marginBottom: 10, cursor: 'pointer', padding: 12 }} onClick={() => setSel(p.id)}>
							<b>v{p.version}</b> {p.status === 'live' ? <span className="pill ok">live</span> : p.status === 'draft' ? <span className="pill warn">draft</span> : <span className="pill">archived</span>}
							<div className="small muted">{dt(p.created_at)} · {p.created_by}</div>{p.note && <div className="small">{p.note}</div>}
							{name === 'extractor' && <div><E e={p.eval} /></div>}
						</div>))}
				</Card>
				<div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
					<Card title={cur ? `v${cur.version} (${cur.status})` : 'New'} tone="blue" right={<button className="btn small" onClick={() => setPreview(!preview)}>{preview ? 'Hide' : 'Show'} filled-in live prompt</button>}>
						{preview ? (prev.isLoading ? <Loading /> : <pre className="json">{prev.data?.text}</pre>) : <textarea className="code" value={body} onChange={(e) => setBody(e.target.value)} />}
						<div className="row">
							<input placeholder="What changed (for the changelog)" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1 }} />
							<button className="btn" disabled={!body.trim() || body === cur?.body} onClick={() => draft.mutate()}>Save as new draft</button>
							{name === 'extractor' && cur && <button className="btn" disabled={evalStatus.data?.running} onClick={() => evaluate.mutate(cur.id)}>Evaluate on golden set</button>}
							{cur && cur.status !== 'live' && <button className="btn pink" onClick={() => confirm(`Publish v${cur.version}? It is used from the next email.`) && publish.mutate(cur.id)}>{cur.status === 'archived' ? 'Roll back to this version' : 'Publish'}</button>}
						</div>
						{evalStatus.data?.running && <div className="small">Evaluating… {evalStatus.data.done} / {evalStatus.data.total}</div>}
						{evalStatus.data?.error && <div className="error">{evalStatus.data.error}</div>}
						{name === 'extractor' && cur && cur.id !== live?.id && <div className="small" style={{ marginTop: 8 }}>This version: <E e={cur.eval} /><br />Live (v{live?.version}): <E e={live?.eval} /></div>}
						<ErrorBox error={draft.error || publish.error || evaluate.error} />
					</Card>
					{name === 'extractor' && (
						<Card title="Test on a sample email" tone="teal">
							<p className="small muted" style={{ marginTop: 0 }}>Runs the selected version with grounding and verification. Nothing is stored. Use synthetic text.</p>
							<div className="grid2"><label className="f">Subject<input value={sample.subject} onChange={(e) => setSample({ ...sample, subject: e.target.value })} /></label><label className="f">From<input value={sample.from} onChange={(e) => setSample({ ...sample, from: e.target.value })} /></label></div>
							<label className="f">Body<textarea rows={6} value={sample.body} onChange={(e) => setSample({ ...sample, body: e.target.value })} /></label>
							<div className="row"><button className="btn primary" disabled={test.isPending || !sample.body.trim()} onClick={() => test.mutate()}>{test.isPending ? 'Testing…' : `Test v${cur?.version ?? ''}`}</button></div>
							<ErrorBox error={test.error} />
							{test.data && (
								<div style={{ marginTop: 12 }}>
									{(test.data.verdicts || []).length === 0 && <div className="muted">No issues and no working-well signals found.</div>}
									{(test.data.verdicts || []).map((v: any, k: number) => (
										<div key={k} className={`card ${v.verdict.verdict === 'verified' ? 'ok' : v.verdict.verdict === 'rejected' ? '' : 'amber'}`} style={{ marginBottom: 10 }}>
											<div className="row" style={{ marginTop: 0 }}><b>{v.kind === 'issue' ? v.candidate.title : `Working well: ${v.candidate.type}`}</b>{v.kind === 'issue' && <Level v={v.verdict.criticality || v.candidate.criticality} />}<span className="pill">{v.verdict.verdict}</span><span className="small muted">confidence {Math.round(v.verdict.finalConfidence * 100)}%</span></div>
											<div className="small">{v.verdict.reason}</div>
											{v.candidate.evidence_quote && <div className="quote small" style={{ marginTop: 6 }}>"{v.candidate.evidence_quote}"</div>}
											<details><summary>Full output and checks</summary><pre className="json">{JSON.stringify({ candidate: v.candidate, checks: v.verdict.checks, critic: v.verdict.critic }, null, 2)}</pre></details>
										</div>))}
								</div>
							)}
						</Card>
					)}
				</div>
			</div>
		</div>
	);
}

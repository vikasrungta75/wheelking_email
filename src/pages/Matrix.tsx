import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Title, Tabs, Loading, ErrorBox, Empty, Sparkline, MonthBars, Level } from '../components/ui';
import { d, month, pct, STATUS_LABEL } from '../lib/format';

type Tab = 'offenders' | 'customers' | 'vehicles' | 'categories';
type Lens = 'repeat' | 'working' | 'gaps';
const TAB_LABEL: Record<Tab, string> = { offenders: 'Repeat offenders', customers: 'Repeat customers', vehicles: 'Repeat vehicles', categories: 'Categories' };
const ENTITY: Record<Tab, string> = { offenders: 'Responsible party', customers: 'Customer', vehicles: 'Vehicle', categories: 'Category' };
const LENS_HELP: Record<Lens, string> = {
	repeat: 'Who or what keeps generating issues (at or above the repeat threshold).',
	working: 'Clean or improving: falling monthly issues, no issues in the last two months, or a clean-resolution rate of 90% or more.',
	gaps: 'Rising monthly issues, or Critical issues in two of the last three months.',
};
const thisMonth = () => new Date().toISOString().slice(0, 7);
const shift = (m: string, n: number) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 7);

/** The only page with trends: monthly, at most 12 months. */
export default function Matrix() {
	const [sp, setSp] = useSearchParams();
	const tab = (sp.get('tab') || 'offenders') as Tab;
	const lens = (sp.get('lens') || 'repeat') as Lens;
	const to = sp.get('to') || thisMonth();
	const from = sp.get('from') || shift(to, -11);
	const [sel, setSel] = useState<any>(null);
	const set = (k: string, v: string) => { const p = new URLSearchParams(sp); if (v) p.set(k, v); else p.delete(k); setSp(p, { replace: true }); setSel(null); };
	const q = useQuery({ queryKey: ['matrix', tab, lens, from, to], queryFn: () => api(`/api/matrix${qs({ tab, lens, from, to })}`) });
	const detail = useQuery({ queryKey: ['matrix-entity', tab, sel?.id, from, to], queryFn: () => api(`/api/matrix/${tab}/${sel.id}${qs({ from, to })}`), enabled: !!sel });
	const setFrom = (v: string) => { if (v > to) return; set('from', v < shift(to, -11) ? shift(to, -11) : v); };
	const setTo = (v: string) => { const p = new URLSearchParams(sp); p.set('to', v); if (from > v || from < shift(v, -11)) p.set('from', shift(v, -11)); setSp(p, { replace: true }); setSel(null); };
	return (
		<div className="page">
			<div className="page-h">
				<Title eyebrow="Month by month, up to 12 months" kw="Performance" rest="matrix" sub="Repeat problems, what is working, and gaps, month by month. At most 12 months." />
				<div className="row" style={{ marginTop: 0 }}>
					<span className="muted small">From</span><input type="month" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
					<span className="muted small">to</span><input type="month" value={to} max={thisMonth()} onChange={(e) => setTo(e.target.value)} />
					<button className="btn small" onClick={() => { const p = new URLSearchParams(sp); p.delete('from'); p.delete('to'); setSp(p); setSel(null); }}>Last 12 months</button>
				</div>
			</div>
			<div className="row" style={{ justifyContent: 'space-between', marginTop: 0 }}>
				<Tabs<Tab> value={tab} onChange={(v) => set('tab', v)} tabs={(Object.keys(TAB_LABEL) as Tab[]).map((k) => ({ key: k, label: TAB_LABEL[k] }))} />
				<Tabs<Lens> value={lens} onChange={(v) => set('lens', v)} tabs={[{ key: 'repeat', label: 'Repeat problems' }, { key: 'working', label: "What's working" }, { key: 'gaps', label: 'Gaps' }]} />
			</div>
			<p className="muted" style={{ margin: 0 }}>{LENS_HELP[lens]}{q.data?.threshold ? ` Repeat threshold: ${q.data.threshold} issues in the range.` : ''}{q.data?.partialMonth ? ` ${month(q.data.partialMonth)} is not finished, so it is left out of the trend direction.` : ''}</p>
			<Card tone={lens === 'working' ? 'ok' : lens === 'gaps' ? 'pink' : 'blue'}>
				{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data.rows.length ? <Empty>Nothing in this lens for the selected months</Empty> : (
					<div className="table-wrap">
						<table className="tbl">
							<thead><tr><th>{ENTITY[tab]}</th><th className="num">Issues</th><th className="num">Critical / High</th><th className="num">Open now</th><th>Last seen</th><th>{tab === 'categories' ? 'Top customer' : 'Top category'}</th><th className="num">Clean rate</th><th>Monthly trend ({month(q.data.months[0])} – {month(q.data.months[q.data.months.length - 1])})</th><th /><th>Status</th></tr></thead>
							<tbody>{q.data.rows.map((r: any) => (
								<tr key={r.id} className={`click ${sel?.id === r.id ? 'sel' : ''}`} onClick={() => setSel(r)}>
									<td><b>{r.label}</b></td><td className="num">{r.total}</td><td className="num">{r.critHigh}</td><td className="num">{r.open}</td>
									<td className="nowrap">{d(r.lastSeen)}</td><td className="small">{r.top || '—'}</td><td className="num" title="(working-well records + resolved issues) / (issues + working-well records)">{pct(r.cleanRate)}</td>
									<td><Sparkline values={r.series} color={r.status === 'Worsening' ? '#F00D69' : r.status === 'Improving' ? '#10a37f' : '#4C80FF'} /></td>
									<td className={`arrow-${r.direction}`} title="Recent months compared with the earlier ones">{r.direction === 'up' ? '▲' : r.direction === 'down' ? '▼' : '▬'}</td>
									<td><span className={`chip-status ${r.status}`}>{r.status}</span></td>
								</tr>))}</tbody>
						</table>
					</div>
				)}
			</Card>
			{sel && (
				<Card title={<><span className="kw">{sel.label}</span> by month</>} tone="navy" right={<button className="btn small" onClick={() => setSel(null)}>Close</button>}>
					{detail.isLoading ? <Loading /> : detail.data && (
						<>
							<MonthBars data={detail.data.monthly} labelOf={month} />
							<h4>Issues ({detail.data.issues.length})</h4>
							<div className="table-wrap" style={{ maxHeight: 360 }}>
								<table className="tbl"><tbody>{detail.data.issues.map((i: any) => (
									<tr key={i.id} className="click" onClick={() => window.location.assign(`/historical?issue=${i.id}`)}>
										<td><Level v={i.criticality} /></td><td>#{i.id} {i.title}</td><td className="small">{i.category}</td><td className="small">{i.customer || ''}</td><td className="small">{i.department}</td><td className="nowrap small">{d(i.email_day)}</td><td className="small">{STATUS_LABEL[i.status]}</td></tr>))}</tbody></table>
							</div>
						</>
					)}
				</Card>
			)}
		</div>
	);
}

import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, Stat, RangeBar, useRange, Loading, ErrorBox, Tabs, Cat } from '../components/ui';
import { HBars, Sparkline } from '../components/Charts';
import { Markdown } from '../lib/md';
import { n, d, dt } from '../lib/format';

const h1 = (v: number | null | undefined) => (v == null ? '—' : (Math.round(v * 10) / 10).toLocaleString('en-CA'));
const Trend = ({ t }: { t: string }) => (t === 'up' ? <span className="rag rag-red">rising</span> : t === 'down' ? <span className="rag rag-green">falling</span> : <span className="muted small">flat</span>);

/** Business health: customers and on-time, detention, yard security, billing pipeline, trends, departments (skills S08, S10 to S17). */
export default function Business() {
	const [sp, setSp] = useSearchParams();
	const tab = sp.get('tab') || 'departments';
	const setTab = (t: string) => { const p = new URLSearchParams(sp); p.set('tab', t); setSp(p, { replace: true }); };
	return (
		<div className="page">
			<div className="page-h"><h1><span className="kw">Business</span> health</h1><RangeBar /></div>
			<Tabs value={tab} onChange={setTab} tabs={[{ key: 'departments', label: 'Departments' }, { key: 'customers', label: 'Customers and on-time' }, { key: 'detention', label: 'Detention' }, { key: 'yard', label: 'Yard security' }, { key: 'pipeline', label: 'Billing pipeline' }, { key: 'trends', label: 'Trends' }]} />
			{tab === 'departments' && <Departments />}
			{tab === 'customers' && <Customers />}
			{tab === 'detention' && <Detention />}
			{tab === 'yard' && <Yard />}
			{tab === 'pipeline' && <Pipeline />}
			{tab === 'trends' && <Trends />}
		</div>
	);
}

function Departments() {
	const { to } = useRange();
	const [dept, setDept] = useState('operations');
	const qc = useQueryClient();
	const list = useQuery({ queryKey: ['departments', to], queryFn: () => api(`/api/departments${qs({ to })}`) });
	const q = useQuery({ queryKey: ['department', dept, to], queryFn: () => api(`/api/departments/${dept}${qs({ to })}`) });
	const run = useMutation({ mutationFn: () => api(`/api/departments/${dept}/report${qs({ to })}`, { body: {} }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['department'] }); qc.invalidateQueries({ queryKey: ['departments'] }); } });
	const [shown, setShown] = useState<number | null>(null);
	if (list.isLoading) return <Loading />;
	const rep = q.data?.history?.find((h: any) => h.id === shown) || q.data?.history?.[0];
	return (
		<>
			<p className="muted">Each department sees its own reports: what is better than its 28-day average (green), what is worse (red), open items and who has most. A written health report is made each Monday and on request (skill "How to write a department health report").</p>
			<Tabs value={dept} onChange={(k) => { setDept(k); setShown(null); }} tabs={(list.data?.departments || []).map((x: any) => ({ key: x.key, label: x.label }))} />
			{q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : (
				<div className="grid2">
					<Card title={`${q.data.department.label}: reports`} right={<small className="muted">yesterday against the 28-day average</small>}>
						<table className="tbl small"><thead><tr><th></th><th>Report</th><th className="num">Latest</th><th className="num">28-day avg</th><th className="num">Change</th><th className="num">Open</th><th className="num">Oldest</th><th>Most lines</th></tr></thead>
							<tbody>{q.data.reports.map((r: any) => <tr key={r.key}><td><span className={`dot ${r.state === 'info' ? '' : r.state}`} /></td><td><Link to={`/reports/${encodeURIComponent(r.key)}`}>{r.name}</Link></td>
								<td className="num">{n(r.latest)}</td><td className="num">{h1(r.avg28)}</td><td className="num">{r.change_pct == null ? '—' : `${r.change_pct > 0 ? '+' : ''}${r.change_pct}%`}</td>
								<td className="num">{n(r.open_items)}</td><td className="num">{r.oldest_open_days || '—'}</td><td className="small">{r.top_person || ''}</td></tr>)}</tbody></table>
					</Card>
					<Card title="Health report" right={<button className="btn small primary" disabled={run.isPending} onClick={() => run.mutate()}>{run.isPending ? 'Writing…' : 'Write now'}</button>}>
						{q.data.history.length > 1 && <div className="filters">{q.data.history.map((h: any) => <button key={h.id} className={`chip ${rep?.id === h.id ? 'on' : ''}`} onClick={() => setShown(h.id)}>{d(h.day)}</button>)}</div>}
						{rep ? <><div className="muted small">Week ending {d(rep.day)} · {rep.model} · {dt(rep.created_at)}</div><div className="scroll-300"><Markdown text={rep.narrative} /></div></> : <div className="empty">No health report yet for this department</div>}
					</Card>
				</div>)}
		</>
	);
}

function Customers() {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['customers', from, to], queryFn: () => api(`/api/business/customers${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const c = q.data;
	// the latest complete month (the current month has only a few days)
	const last = c.otp.filter((m: any) => m.month < to.slice(0, 7)).pop() || c.otp[c.otp.length - 1];
	return (
		<>
			<div className="stats">
				{last && <Stat label={`on-time delivery, ${last.month}`} value={`${last.delivery_pct}%`} sub={`${n(last.late_deliveries)} late of ${n(last.deliveries)}`} />}
				{last && <Stat label={`on-time pickup, ${last.month}`} value={`${last.pickup_pct}%`} sub={`${n(last.late_pickups)} late of ${n(last.pickups)}`} />}
				<Stat label="customers getting worse" value={n(c.at_risk.length)} sub={c.at_risk.slice(0, 3).map((x: any) => x.customer).join(', ')} tone={c.at_risk.length ? 'warn' : ''} />
			</div>
			<div className="grid2">
				<Card title="On-time % by month" right={<small className="muted">daily on-time report totals (Team 1 in the sample)</small>}>
					<table className="tbl small"><thead><tr><th>Month</th><th className="num">Pickups</th><th className="num">On time</th><th className="num">Deliveries</th><th className="num">On time</th></tr></thead>
						<tbody>{c.otp.map((m: any) => <tr key={m.month}><td>{m.month}</td><td className="num">{n(m.pickups)}</td><td className="num">{m.pickup_pct}%</td><td className="num">{n(m.deliveries)}</td><td className="num">{m.delivery_pct}%</td></tr>)}</tbody></table>
					<div className="row"><Sparkline values={c.otp.map((m: any) => m.delivery_pct || 0)} color="#F00D69" width={240} height={40} /><small className="muted"> delivery on-time %</small></div>
				</Card>
				<Card title="Customers getting worse" right={<small className="muted">last 7 days against the 7 before</small>}>
					<HBars rows={c.at_risk.map((x: any) => ({ label: x.customer, value: x.lines_last7, sub: `was ${n(x.lines_prev7)}` }))} color="#e03131" />
				</Card>
			</div>
			<Card title="Late loads and waiting time by customer">
				<table className="tbl small"><thead><tr><th>Customer</th><th className="num">Late delivery lines</th><th className="num">Late pickup lines</th><th className="num">Waiting lines</th><th className="num">Orders waited</th><th className="num">Median wait (h)</th><th className="num">Worst wait (h)</th><th className="num">ETA inputs missing</th><th>Trend</th></tr></thead>
					<tbody>{c.customers.map((x: any) => <tr key={x.customer}><td>{x.customer}{x.drop_trailer ? <small className="muted"> drop trailer</small> : null}</td><td className="num">{n(x.late_delivery_lines)}</td><td className="num">{n(x.late_pickup_lines)}</td>
						<td className="num">{n(x.waiting_lines)}</td><td className="num">{n(x.waiting_orders)}</td><td className="num">{h1(x.median_wait_h)}</td><td className="num">{h1(x.max_wait_h)}</td><td className="num">{n(x.eta_missing_lines)}</td><td><Trend t={x.trend} /></td></tr>)}</tbody></table>
			</Card>
		</>
	);
}

function Detention() {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['detention', from, to], queryFn: () => api(`/api/business/detention${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const r = q.data;
	return (
		<>
			<p className="muted">Orders whose longest wait at pickup or delivery was above the free time ({r.free_hours} hours, Settings → Alerts). These are <b>possible</b> detention charges: the platform cannot see invoices, so Finance should confirm what was billed. Drop-trailer customers are left out ({n(r.excluded_drop_trailer)} orders).</p>
			<div className="stats">
				<Stat label="orders above free time" value={n(r.total_orders)} sub={r.total_orders > r.orders.length ? `longest ${n(r.orders.length)} listed` : ''} />
				<Stat label="hours above free time" value={n(r.customers.reduce((s: number, c: any) => s + c.hours_over, 0))} />
				<Stat label="TONU trips listed" value={n(r.tonu.length)} />
			</div>
			<div className="grid2">
				<Card title="By customer"><table className="tbl small"><thead><tr><th>Customer</th><th className="num">Orders</th><th className="num">Hours over</th><th>Longest</th></tr></thead>
					<tbody>{r.customers.map((c: any) => <tr key={c.customer}><td>{c.customer}</td><td className="num">{n(c.orders)}</td><td className="num">{n(c.hours_over)}</td><td className="small">{c.worst.map((w: any) => `${w.order_no} (${w.hours} h)`).join(', ')}</td></tr>)}</tbody></table></Card>
				<Card title="Orders" right={<a className="btn small" href={`/api/business/detention.csv${qs({ from, to })}`}>Download CSV</a>}>
					<div className="scroll-300"><table className="tbl small"><thead><tr><th>Order</th><th>Customer</th><th>Stop</th><th className="num">Longest wait (h)</th><th>Day</th></tr></thead>
						<tbody>{r.orders.slice(0, 200).map((o: any) => <tr key={`${o.customer}|${o.order_no}`}><td>{o.order_no}</td><td>{o.customer}</td><td>{o.stop_type}</td><td className="num">{h1(o.max_wait_h)}</td><td>{d(o.last_day)}</td></tr>)}</tbody></table></div>
				</Card>
			</div>
		</>
	);
}

function Yard() {
	const { from, to } = useRange();
	const q = useQuery({ queryKey: ['yard', from, to], queryFn: () => api(`/api/business/yard${qs({ from, to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const y = q.data;
	return (
		<>
			<div className="stats">
				<Stat label="truck-days out of the yard without a trip" value={n(y.truck_days)} sub={`${n(y.allowed_truck_days)} in categories allowed to move`} />
				<Stat label="reached Alert 3 (two warnings, no action)" value={`${y.level3_pct}%`} tone={y.level3_pct >= 25 ? 'warn' : ''} />
				<Stat label="rare trucks in the last 2 days" value={n(y.rare.length)} sub="not seen in the 30 days before" tone={y.rare.length ? 'warn' : ''} />
			</div>
			<div className="grid2">
				<Card title="Highest alert level reached"><HBars rows={y.levels.map((l: any) => ({ label: `Alert ${l.level}`, value: l.truck_days, color: l.level === 3 ? '#e03131' : l.level === 2 ? '#f08c00' : '#4C80FF' }))} /></Card>
				<Card title="By truck category" right={<small className="muted">allowed categories: Settings → Alerts</small>}><HBars rows={y.categories.map((c: any) => ({ label: c.category, value: c.truck_days, color: c.allowed ? '#adb5bd' : '#E89040', sub: c.allowed ? 'allowed' : '' }))} /></Card>
			</div>
			<div className="grid2">
				<Card title="Rare trucks: check first">
					{y.rare.length ? <table className="tbl small"><thead><tr><th>Truck</th><th>Day</th><th>Alert</th><th>Category</th><th>Yard</th><th></th></tr></thead>
						<tbody>{y.rare.map((t: any) => <tr key={`${t.truck}|${t.day}`}><td><b>{t.truck}</b></td><td>{d(t.day)}</td><td>{t.level || 1}</td><td>{t.category || '—'}</td><td className="small">{t.yard}</td><td>{t.night ? <span className="rag rag-red">night</span> : null}</td></tr>)}</tbody></table> : <div className="empty">None</div>}
				</Card>
				<Card title="Repeat trucks: process to fix">
					<table className="tbl small"><thead><tr><th>Truck</th><th>Category</th><th className="num">Days</th><th className="num">Alert 3 days</th><th>Yards</th></tr></thead>
						<tbody>{y.repeat.slice(0, 25).map((t: any) => <tr key={t.truck}><td><Link to={`/issues?tab=offenders&dim=truck&q=${encodeURIComponent(t.truck)}`}>{t.truck}</Link></td><td>{t.category}{t.allowed ? <small className="muted"> allowed</small> : null}</td><td className="num">{n(t.days)}</td><td className="num">{n(t.level3_days)}</td><td className="small">{t.yards.join('; ')}</td></tr>)}</tbody></table>
				</Card>
			</div>
		</>
	);
}

function Pipeline() {
	const { to } = useRange();
	const q = useQuery({ queryKey: ['pipeline', to], queryFn: () => api(`/api/business/pipeline${qs({ to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const p = q.data;
	return (
		<>
			<p className="muted">Work and money stuck between delivery and invoice. Each stage is the daily count stated in its report, averaged by week over the last 8 weeks. Red when a stage has risen 3 weeks running.</p>
			<Card>
				<table className="tbl"><thead><tr><th>Stage</th><th>Owner</th><th className="num">Latest</th><th className="num">Value stated</th><th>8 weeks</th><th className="num">Change over 8 weeks</th><th>Rising</th></tr></thead>
					<tbody>{p.stages.map((s: any) => <tr key={s.stage}><td><b>{s.stage}</b></td><td className="small">{s.owner}</td><td className="num">{n(s.latest)}</td><td className="num">{s.latest_value ? n(Math.round(s.latest_value)) : '—'}</td>
						<td><Sparkline values={s.weeks.map((w: any) => w.avg)} color={s.rising_weeks >= 3 ? '#e03131' : '#5D2CA4'} /></td><td className="num">{s.change_pct == null ? '—' : `${s.change_pct > 0 ? '+' : ''}${s.change_pct}%`}</td>
						<td>{s.rising_weeks >= 3 ? <span className="rag rag-red">{s.rising_weeks} weeks</span> : s.rising_weeks ? <span className="small">{s.rising_weeks} week(s)</span> : <span className="muted small">no</span>}</td></tr>)}</tbody></table>
			</Card>
		</>
	);
}

function Trends() {
	const { to } = useRange();
	const q = useQuery({ queryKey: ['drift', to], queryFn: () => api(`/api/business/drift${qs({ to })}`) });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const r = q.data.reports;
	return (
		<>
			<p className="muted">Slow changes that never show as a spike: the last 28 days against the 90 days before, kept for at least three weeks (threshold in Settings → Alerts).</p>
			<div className="grid2">
				{['worse', 'better'].map((dir) => (
					<Card key={dir} title={dir === 'worse' ? 'Getting worse' : 'Getting better'}>
						<div className="table-wrap"><table className="tbl small"><thead><tr><th>Report</th><th className="num">Before (a day)</th><th className="num">Last 28 days</th><th className="num">Change</th></tr></thead>
							<tbody>{r.filter((x: any) => x.direction === dir).map((x: any) => <tr key={x.family_key}><td><Cat c={x.category} label={x.name} />{x.status_list ? <small className="muted"> status list</small> : null}</td><td className="num">{n(x.before)}</td><td className="num">{n(x.recent)}</td><td className="num">{x.change_pct > 0 ? '+' : ''}{x.change_pct}%</td></tr>)}</tbody></table></div>
					</Card>))}
			</div>
		</>
	);
}

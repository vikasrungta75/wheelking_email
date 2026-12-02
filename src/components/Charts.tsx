import React, { useState } from 'react';
import { n, d } from '../lib/format';

/** Stacked or single bars over days. series: [{key,label,color}] */
export function DayBars({ data, series, height = 180 }: { data: Record<string, any>[]; series: { key: string; label: string; color: string }[]; height?: number }) {
	const [hover, setHover] = useState<number | null>(null);
	if (!data.length) return <div className="empty">No data in this period</div>;
	const max = Math.max(1, ...data.map((r) => series.reduce((s, x) => s + (Number(r[x.key]) || 0), 0)));
	const w = 100 / data.length;
	const h = hover != null ? data[hover] : null;
	return (
		<div className="chart">
			<svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ width: '100%', height }} onMouseLeave={() => setHover(null)}>
				{data.map((r, i) => {
					let y = height;
					return (
						<g key={i} onMouseEnter={() => setHover(i)}>
							<rect x={i * w} y={0} width={w} height={height} fill={hover === i ? 'rgba(0,0,0,0.04)' : 'transparent'} />
							{series.map((s) => {
								const v = Number(r[s.key]) || 0;
								const bh = (v / max) * (height - 6);
								y -= bh;
								return <rect key={s.key} x={i * w + w * 0.12} y={y} width={w * 0.76} height={bh} fill={s.color} />;
							})}
						</g>
					);
				})}
			</svg>
			<div className="chart-foot">
				<span>{d(data[0].day)}</span>
				<span className="legend">{series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</span>
				<span>{d(data[data.length - 1].day)}</span>
			</div>
			{h && <div className="chart-tip">{d(h.day)}: {series.map((s) => `${s.label} ${n(h[s.key])}`).join(' · ')}</div>}
		</div>
	);
}

export function Sparkline({ values, width = 110, height = 26, color = '#1971c2' }: { values: number[]; width?: number; height?: number; color?: string }) {
	if (!values.length) return null;
	const max = Math.max(1, ...values);
	const step = width / Math.max(1, values.length - 1);
	const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`).join(' ');
	return <svg width={width} height={height} className="spark"><polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" /></svg>;
}

/** Horizontal bars with labels. */
export function HBars({ rows, color = '#1971c2', onClick }: { rows: { label: string; value: number; color?: string; sub?: string }[]; color?: string; onClick?: (label: string) => void }) {
	const max = Math.max(1, ...rows.map((r) => r.value));
	return (
		<div className="hbars">
			{rows.map((r) => (
				<div key={r.label} className={`hbar${onClick ? ' click' : ''}`} onClick={() => onClick?.(r.label)}>
					<div className="hbar-label" title={r.label}>{r.label}</div>
					<div className="hbar-track"><div className="hbar-fill" style={{ width: `${(r.value / max) * 100}%`, background: r.color || color }} /></div>
					<div className="hbar-val">{n(r.value)}{r.sub ? <small> {r.sub}</small> : null}</div>
				</div>
			))}
		</div>
	);
}

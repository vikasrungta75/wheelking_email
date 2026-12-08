export const n = (v: number | null | undefined) => (v == null ? '—' : Number(v).toLocaleString('en-IN'));
export const dt = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const d = (v: string | null | undefined) => (v ? new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);
export const ago = (v: string | null | undefined) => {
	if (!v) return 'never';
	const s = (Date.now() - new Date(v).getTime()) / 1000;
	if (s < 90) return 'just now';
	if (s < 5400) return `${Math.round(s / 60)} min ago`;
	if (s < 129600) return `${Math.round(s / 3600)} h ago`;
	return `${Math.round(s / 86400)} days ago`;
};
export const month = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
export const LEVEL_COLORS: Record<string, string> = { Critical: '#F00D69', High: '#E89040', Medium: '#4C80FF', Low: '#8a90a6' };
export const STATUS_LABEL: Record<string, string> = { open: 'Open', acknowledged: 'Acknowledged', in_progress: 'In progress', resolved: 'Resolved', dismissed: 'Dismissed' };
export const WORKING_LABEL: Record<string, string> = { positive_feedback: 'Positive feedback', sla_met: 'SLA met / on time', resolved_confirmed: 'Confirmed resolved', clean_handling: 'Handled cleanly' };

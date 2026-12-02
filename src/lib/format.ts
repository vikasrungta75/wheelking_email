export const n = (v: number | null | undefined) => (v == null ? '—' : Number(v).toLocaleString('en-CA'));
export const dt = (v: string | null | undefined) => (v ? new Date(v).toLocaleString('en-CA', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
export const d = (v: string | null | undefined) => (v ? new Date(`${String(v).slice(0, 10)}T12:00:00`).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }) : '—');
export const ago = (v: string | null | undefined) => {
	if (!v) return '—';
	const s = (Date.now() - new Date(v).getTime()) / 1000;
	if (s < 90) return 'just now';
	if (s < 5400) return `${Math.round(s / 60)} min ago`;
	if (s < 129600) return `${Math.round(s / 3600)} h ago`;
	return `${Math.round(s / 86400)} days ago`;
};
export const addDays = (day: string, k: number) => new Date(new Date(`${day}T12:00:00Z`).getTime() + k * 86400_000).toISOString().slice(0, 10);
export const CAT_COLORS: Record<string, string> = {
	service: '#d9480f', security: '#c2255c', dispatch: '#1971c2', documents: '#2f9e44', billing: '#e67700', maintenance: '#6741d9',
	compliance: '#0c8599', border: '#5c940d', performance: '#868e96', system: '#212529', other: '#adb5bd',
};

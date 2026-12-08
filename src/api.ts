export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; raw?: BodyInit; contentType?: string } = {}): Promise<T> {
	const res = await fetch(path, {
		method: opts.method || (opts.body !== undefined || opts.raw ? 'POST' : 'GET'),
		headers: opts.raw ? { 'content-type': opts.contentType || 'text/csv' } : { 'content-type': 'application/json' },
		body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
		credentials: 'same-origin',
	});
	const data = await res.json().catch(() => ({}));
	if (res.status === 401 && !path.startsWith('/api/auth')) window.location.href = '/login';
	if (!res.ok) throw new ApiError(res.status, (data as any).error || res.statusText);
	return data as T;
}

export const qs = (o: Record<string, unknown>) => {
	const p = new URLSearchParams();
	for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
	const s = p.toString();
	return s ? `?${s}` : '';
};

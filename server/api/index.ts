/** API dispatcher: sign-in routes, session check, role check, CSRF guard, errors. */
import { currentUser, passwordLogin, logoutCookie, ssoStart, ssoCallback, ssoEnabled } from '../auth';
import { getSettings } from '../settings';
import { audit, logError } from '../audit';
import { routes, json, openapi, HttpError } from './router';
import './issues';
import './admin';
import './kb';

const attempts = new Map<string, { n: number; at: number }>();

export async function handle(req: Request, ip: string): Promise<Response> {
	const url = new URL(req.url);
	const path = url.pathname;
	try {
		if (path === '/api/health') return json({ ok: true });
		if (path === '/api/openapi.json') return json(openapi());
		if (path === '/api/auth/options') {
			const s = await getSettings();
			return json({ sso: await ssoEnabled(), local: s.sso.allowLocalLogin, org: s.general.orgName });
		}
		if (path === '/api/auth/login' && req.method === 'POST') {
			const a = attempts.get(ip) || { n: 0, at: Date.now() };
			if (Date.now() - a.at > 15 * 60_000) { a.n = 0; a.at = Date.now(); }
			if (a.n >= 8) return json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429);
			const b: any = await req.json().catch(() => ({}));
			const r = await passwordLogin(String(b.email || ''), String(b.password || ''));
			if (!r.user) { a.n++; attempts.set(ip, a); await audit(String(b.email || '').toLowerCase(), 'login.failed', { ip }); return json({ error: r.error }, 401); }
			attempts.delete(ip);
			await audit(r.user.email, 'login', { reason: 'password', ip });
			return json({ user: r.user }, 200, { 'set-cookie': r.cookie! });
		}
		if (path === '/api/auth/sso/start') {
			const r = await ssoStart();
			return new Response(null, { status: 302, headers: { location: r.location, 'set-cookie': r.cookie } });
		}
		if (path === '/api/auth/sso/callback') {
			const r = await ssoCallback(req, url);
			if ('error' in r) { await logError('auth', r.error, null, null, 'warn'); return new Response(null, { status: 302, headers: { location: `/login?error=${encodeURIComponent(r.error)}` } }); }
			await audit(r.user.email, 'login', { reason: 'microsoft', ip });
			return new Response(null, { status: 302, headers: { location: '/', 'set-cookie': r.cookie } });
		}
		if (path === '/api/auth/logout') return json({ ok: true }, 200, { 'set-cookie': logoutCookie() });
		const user = await currentUser(req);
		if (!user) return json({ error: 'Please sign in' }, 401);
		if (path === '/api/auth/me') return json({ user, org: (await getSettings()).general.orgName });
		// CSRF: state-changing requests must not be plain form posts (cookies are SameSite=Lax too)
		if (!['GET', 'HEAD'].includes(req.method)) {
			const ct = (req.headers.get('content-type') || '').toLowerCase();
			if (/application\/x-www-form-urlencoded|multipart\/form-data|text\/plain/.test(ct)) return json({ error: 'Unsupported content type' }, 415);
		}
		for (const r of routes) {
			if (r.method !== req.method) continue;
			const m = path.match(r.re);
			if (!m) continue;
			if (r.access === 'admin' && user.role !== 'admin') return json({ error: 'Administrators only' }, 403);
			if (r.access === 'act' && user.role === 'viewer') return json({ error: 'Your role is read-only' }, 403);
			const params: Record<string, string> = {};
			r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
			const out = await r.h({ req, url, user, params, body: () => req.json().catch(() => ({})), ip });
			return out instanceof Response ? out : json(out);
		}
		return json({ error: 'Not found' }, 404);
	} catch (e: any) {
		if (e instanceof HttpError) return json({ error: e.message }, e.status);
		await logError('api', `${req.method} ${path}: ${e.message}`, { stack: String(e.stack || '').slice(0, 1500) });
		return json({ error: e.message || 'Internal error' }, 500);
	}
}

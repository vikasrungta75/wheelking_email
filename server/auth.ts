/**
 * Sign-in: Microsoft Entra ID single sign-on (preferred) and local accounts (fallback, can be turned off).
 * Users must exist in the app before they can sign in with Microsoft: the admin adds them and their role.
 * MFA is whatever the Wheel King tenant enforces on Entra sign-in. Sessions are a signed, HTTP-only cookie.
 */
import bcrypt from 'bcryptjs';
import { randomBytes, createHash } from 'node:crypto';
import { SignJWT, jwtVerify, createRemoteJWKSet } from 'jose';
import { one, q } from './db';
import { getSettings, secret } from './settings';

export type Role = 'admin' | 'management' | 'dept_head' | 'viewer';
export interface User { id: number; email: string; name: string; role: Role; departments: number[] }

const COOKIE = 'wk_session';
const key = () => new TextEncoder().encode(process.env.JWT_SECRET || '');
const secure = () => ((process.env.APP_URL || '').startsWith('https') ? '; Secure' : '');

async function sessionCookie(userId: number) {
	const token = await new SignJWT({ uid: userId }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('12h').sign(key());
	return `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${secure()}`;
}
export const logoutCookie = () => `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

export async function loadUser(id: number): Promise<User | null> {
	return one<User>(`select u.id, u.email, u.name, u.role, coalesce(array_agg(ud.department_id) filter (where ud.department_id is not null), '{}') departments
		from users u left join user_departments ud on ud.user_id=u.id where u.id=$1 and u.active group by u.id`, [id]);
}

export async function currentUser(req: Request): Promise<User | null> {
	const m = (req.headers.get('cookie') || '').match(new RegExp(`${COOKIE}=([^;]+)`));
	if (!m) return null;
	try {
		const { payload } = await jwtVerify(m[1], key());
		return await loadUser(Number(payload.uid));
	} catch {
		return null;
	}
}

export async function passwordLogin(email: string, password: string) {
	const s = await getSettings();
	if (!s.sso.allowLocalLogin) return { error: 'Sign in with Microsoft' };
	const u = await one<any>('select * from users where email=$1 and active', [email.trim().toLowerCase()]);
	if (!u?.password_hash || !(await bcrypt.compare(password, u.password_hash))) return { error: 'Wrong email or password' };
	await q('update users set last_login_at=now() where id=$1', [u.id]);
	return { user: await loadUser(u.id), cookie: await sessionCookie(u.id) };
}

export async function hashPassword(p: string) {
	if (!p || p.length < 12) throw new Error('Passwords need at least 12 characters');
	return bcrypt.hash(p, 11);
}

// ── Microsoft Entra ID (OpenID Connect, authorisation code flow) ─────────────
const SSO_COOKIE = 'wk_sso';
async function ssoConfig() {
	const s = await getSettings();
	const tenant = s.sso.tenantId || s.microsoft.tenantId;
	const clientId = s.sso.clientId || s.microsoft.clientId;
	return { enabled: s.sso.enabled && !!tenant && !!clientId, tenant, clientId, clientSecret: await secret('ssoClientSecret'), redirect: `${process.env.APP_URL || 'http://localhost:8888'}/api/auth/sso/callback` };
}
export async function ssoEnabled() { return (await ssoConfig()).enabled; }

export async function ssoStart(): Promise<{ location: string; cookie: string }> {
	const c = await ssoConfig();
	if (!c.enabled) throw new Error('Microsoft sign-in is not set up');
	const state = randomBytes(16).toString('hex');
	const nonce = randomBytes(16).toString('hex');
	const verifier = randomBytes(32).toString('base64url');
	const challenge = createHash('sha256').update(verifier).digest('base64url');
	const params = new URLSearchParams({ client_id: c.clientId, response_type: 'code', redirect_uri: c.redirect, response_mode: 'query', scope: 'openid profile email', state, nonce, code_challenge: challenge, code_challenge_method: 'S256' });
	const blob = await new SignJWT({ state, nonce, verifier }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('10m').sign(key());
	return { location: `https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/authorize?${params}`, cookie: `${SSO_COOKIE}=${blob}; HttpOnly; SameSite=Lax; Path=/api/auth/sso; Max-Age=600${secure()}` };
}

export async function ssoCallback(req: Request, url: URL): Promise<{ cookie: string; user: User } | { error: string }> {
	const c = await ssoConfig();
	const m = (req.headers.get('cookie') || '').match(new RegExp(`${SSO_COOKIE}=([^;]+)`));
	if (!m) return { error: 'Sign-in expired. Try again.' };
	let st: any;
	try { st = (await jwtVerify(m[1], key())).payload; } catch { return { error: 'Sign-in expired. Try again.' }; }
	if (url.searchParams.get('error')) return { error: url.searchParams.get('error_description') || 'Microsoft sign-in failed' };
	if (url.searchParams.get('state') !== st.state) return { error: 'Sign-in could not be verified (state)' };
	const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/oauth2/v2.0/token`, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: c.redirect, code_verifier: st.verifier }),
	});
	const tok: any = await res.json().catch(() => ({}));
	if (!res.ok || !tok.id_token) return { error: `Microsoft sign-in failed: ${tok.error_description || res.status}` };
	const jwks = createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${encodeURIComponent(c.tenant)}/discovery/v2.0/keys`));
	let claims: any;
	try {
		claims = (await jwtVerify(tok.id_token, jwks, { audience: c.clientId, issuer: `https://login.microsoftonline.com/${claims_tid(tok.id_token) || c.tenant}/v2.0` })).payload;
	} catch (e: any) { return { error: `Token not valid: ${e.message}` }; }
	if (claims.nonce !== st.nonce) return { error: 'Sign-in could not be verified (nonce)' };
	const email = String(claims.email || claims.preferred_username || '').toLowerCase();
	const u = await one<any>('select id from users where active and (lower(email)=$1 or sso_subject=$2)', [email, claims.oid || claims.sub]);
	if (!u) return { error: `${email} has no access. Ask an administrator to add you.` };
	await q('update users set last_login_at=now(), sso_subject=$2 where id=$1', [u.id, claims.oid || claims.sub]);
	return { cookie: await sessionCookie(u.id), user: (await loadUser(u.id))! };
}
function claims_tid(idToken: string): string | null {
	try { return JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()).tid || null; } catch { return null; }
}

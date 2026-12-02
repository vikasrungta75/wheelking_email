/** Email + password sign-in, a signed session cookie, two roles: admin (settings, users, data) and viewer. */
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { one, q } from './db';

export interface User { id: number; email: string; name: string; role: 'admin' | 'viewer' }
const COOKIE = 'wk_session';
const secret = () => new TextEncoder().encode(process.env.JWT_SECRET || '');

export async function login(email: string, password: string): Promise<{ user: User; cookie: string } | null> {
	const u = await one<any>('select * from users where email=$1', [email.trim().toLowerCase()]);
	if (!u || !(await bcrypt.compare(password, u.password_hash))) return null;
	await q('update users set last_login_at=now() where id=$1', [u.id]);
	const token = await new SignJWT({ uid: u.id }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('12h').sign(secret());
	const secure = (process.env.APP_URL || '').startsWith('https') ? '; Secure' : '';
	return { user: { id: u.id, email: u.email, name: u.name, role: u.role }, cookie: `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${secure}` };
}

export const logoutCookie = () => `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

export async function currentUser(req: Request): Promise<User | null> {
	const m = (req.headers.get('cookie') || '').match(new RegExp(`${COOKIE}=([^;]+)`));
	if (!m) return null;
	try {
		const { payload } = await jwtVerify(m[1], secret());
		return await one<User>('select id, email, name, role from users where id=$1', [payload.uid]);
	} catch {
		return null;
	}
}

export async function hashPassword(p: string) {
	if (!p || p.length < 10) throw new Error('Passwords need at least 10 characters');
	return bcrypt.hash(p, 10);
}

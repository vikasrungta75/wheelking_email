/** Tiny router with roles and an OpenAPI description generated from the route list (/api/openapi.json). */
import type { User } from '../auth';

export type Access = 'public' | 'any' | 'act' | 'admin';
export interface Ctx { req: Request; url: URL; user: User; params: Record<string, string>; body: () => Promise<any>; ip: string }
export type Handler = (c: Ctx) => Promise<Response | unknown>;
interface Route { method: string; path: string; re: RegExp; keys: string[]; access: Access; summary: string; tag: string; query: string[]; h: Handler }

export const routes: Route[] = [];
export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export function route(method: string, path: string, meta: { summary: string; tag: string; access?: Access; query?: string[] }, h: Handler) {
	const keys: string[] = [];
	const re = new RegExp(`^${path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
	routes.push({ method, path, re, keys, access: meta.access || 'any', summary: meta.summary, tag: meta.tag, query: meta.query || [], h });
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

export function page(url: URL, maxSize = 200) {
	const size = Math.max(1, Math.min(maxSize, Number(url.searchParams.get('pageSize') || 50)));
	const p = Math.max(1, Number(url.searchParams.get('page') || 1));
	return { page: p, pageSize: size, offset: (p - 1) * size };
}

export function csv(rows: any[], cols: { key: string; label: string }[]): string {
	const esc = (v: any) => {
		const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
		return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
	};
	return '﻿' + [cols.map((c) => esc(c.label)).join(','), ...rows.map((r) => cols.map((c) => esc(r[c.key])).join(','))].join('\r\n');
}
export const csvResponse = (name: string, text: string) => new Response(text, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` } });

export function openapi() {
	const paths: Record<string, any> = {};
	for (const r of routes) {
		const p = r.path.replace(/:(\w+)/g, '{$1}');
		paths[p] ||= {};
		paths[p][r.method.toLowerCase()] = {
			summary: r.summary,
			tags: [r.tag],
			description: `Access: ${r.access === 'public' ? 'no sign-in' : r.access === 'any' ? 'any signed-in user (rows limited to their departments)' : r.access === 'act' ? 'Admin, Management or Department head' : 'Admin'}`,
			parameters: [
				...r.keys.map((k) => ({ name: k, in: 'path', required: true, schema: { type: 'string' } })),
				...r.query.map((k) => ({ name: k, in: 'query', required: false, schema: { type: 'string' } })),
			],
			responses: { 200: { description: 'OK' }, 401: { description: 'Not signed in' }, 403: { description: 'Not allowed' } },
		};
	}
	return { openapi: '3.0.3', info: { title: 'Wheel King Email Issue Intelligence API', version: '2.0.0', description: 'Read-only email issue flagging for Wheel King TransHaul (Ravity). List endpoints take page and pageSize and return { items, total, page, pageSize }.' }, servers: [{ url: '/' }], components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'wk_session' } } }, security: [{ session: [] }], paths };
}

/**
 * Wheel King Email Issue Intelligence: one Node.js process serves the web app and the REST API and runs the
 * background jobs (analysis every N minutes, moving issues to Historical at midnight, purges, alerts).
 *   npm run build   build the web app into dist/
 *   npm start       start (http://localhost:8888)
 */
import './env';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ensureSchema } from './db';
import { seedDefaults } from './setup';
import { handle } from './api/index';
import { tick } from './jobs';

const port = Number(process.env.PORT || 8888);
const host = process.env.HOST || '127.0.0.1';
for (const k of ['JWT_SECRET', 'ENCRYPTION_KEY']) if ((process.env[k] || '').length < 32) { console.error(`[server] ${k} must be 32+ characters (npm run keys)`); process.exit(1); }
try {
	await ensureSchema();
	await seedDefaults();
} catch (e: any) {
	console.error(`[server] database not ready: ${e.message}`);
	process.exit(1);
}

const dist = path.resolve('dist');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.woff2': 'font/woff2' };
const SECURITY: Record<string, string> = {
	'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
	'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
	...((process.env.APP_URL || '').startsWith('https') ? { 'strict-transport-security': 'max-age=31536000' } : {}),
};

function serveStatic(urlPath: string, res: http.ServerResponse) {
	let clean: string;
	try { clean = decodeURIComponent(urlPath.split('?')[0]); } catch { res.writeHead(400).end(); return; }
	let file = path.normalize(path.join(dist, clean));
	if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
	if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
	if (!fs.existsSync(file)) { res.writeHead(404, { 'content-type': 'text/plain' }).end('Web app not built: run npm run build'); return; }
	res.writeHead(200, { ...SECURITY, 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': clean.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
	fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
	const url = req.url || '/';
	if (!url.startsWith('/api/')) return serveStatic(url, res);
	try {
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const c of req) { size += (c as Buffer).length; if (size > 20 * 1024 * 1024) { res.writeHead(413).end(); return; } chunks.push(c as Buffer); }
		const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() || req.socket.remoteAddress || '';
		const response = await handle(new Request(`http://localhost${url}`, { method: req.method, headers: req.headers as any, body: ['GET', 'HEAD'].includes(req.method || 'GET') ? undefined : Buffer.concat(chunks) }), ip);
		const headers: Record<string, any> = { ...SECURITY };
		response.headers.forEach((v, k) => (headers[k] = v));
		res.writeHead(response.status, headers);
		res.end(Buffer.from(await response.arrayBuffer()));
	} catch (e: any) {
		console.error('[api]', e.message);
		if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
		res.end(JSON.stringify({ error: 'Internal error' }));
	}
});
server.listen(port, host, () => console.log(`[server] RLogistics - Email Intelligence at ${process.env.APP_URL || `http://localhost:${port}`}`));

let timer: NodeJS.Timeout | null = null;
const loop = async () => { await tick(); timer = setTimeout(loop, 60_000); };
if (process.env.WORKER !== 'false') timer = setTimeout(loop, 5_000);
const stop = () => { if (timer) clearTimeout(timer); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 4000).unref(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

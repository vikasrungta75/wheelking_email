/**
 * Sets up a copy on your own computer (Windows, Mac or Linux):  npm run setup-local
 *   1. writes .env from .env.example if there is none (new secret keys, an administrator, the local database)
 *   2. checks the database can be reached and creates the tables
 *   3. builds the web app
 * Then: npm run seed-demo (synthetic demo data, optional), npm start, and open http://localhost:8888
 * Needs Node.js 22+ and PostgreSQL (installed, or started with: docker compose up -d). See docs/LOCAL_SETUP.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execSync } from 'node:child_process';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const major = Number(process.versions.node.split('.')[0]);
if (major < 22) { console.error(`Node.js 22 or later is needed (you have ${process.versions.node}). Get it from https://nodejs.org`); process.exit(1); }

const envFile = path.join(root, '.env');
if (!fs.existsSync(envFile)) {
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
	const ask = async (q: string, d: string) => (await rl.question(`${q} [${d}]: `)).trim() || d;
	console.log('No .env yet: answering a few questions (press Enter to accept the default in brackets).');
	const db = await ask('PostgreSQL connection', 'postgres://wkmail:wkmail@localhost:5432/wkmail?sslmode=disable');
	const email = await ask('Your sign-in email', 'admin@ravity.local');
	let pass = await ask('Your password (12+ characters)', randomBytes(8).toString('hex'));
	if (pass.length < 12) pass = pass.padEnd(12, '0');
	rl.close();
	let text = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
	const set = (k: string, v: string) => { text = text.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`); };
	set('DATABASE_URL', db);
	set('JWT_SECRET', randomBytes(32).toString('hex'));
	set('ENCRYPTION_KEY', randomBytes(32).toString('hex'));
	set('ADMIN_EMAIL', email);
	set('ADMIN_PASSWORD', pass);
	// a local copy starts on synthetic emails and the offline rules; switch to graph / anthropic when ready
	set('MAIL_SOURCE', 'demo');
	set('AI_PROVIDER', 'offline');
	fs.writeFileSync(envFile, text);
	console.log(`\n.env written. Sign in with ${email} / ${pass}\nAdd your Microsoft 365 and AI keys to .env (see docs/LOCAL_SETUP.md), or enter them in the app under Settings.\n`);
} else console.log('.env found: kept.');

process.loadEnvFile(envFile);
const { ensureSchema, getPool } = await import('../server/db');
const { seedDefaults } = await import('../server/setup');
try {
	await ensureSchema();
	await seedDefaults();
	console.log('Database ready.');
} catch (e: any) {
	console.error(`\nCould not reach the database (${e.message}).`);
	console.error('Start PostgreSQL first: with Docker, run "docker compose up -d" in this folder; or install PostgreSQL 15+ and create the user and database named in DATABASE_URL (docs/LOCAL_SETUP.md).');
	process.exit(1);
}
await getPool().end();
console.log('Building the web app…');
execSync('npm run build', { stdio: 'inherit' });
console.log('\nDone. Next:\n  npm run seed-demo        synthetic demo data (12 months of history plus today and yesterday)\n  npm start                start, then open http://localhost:8888\nWith MAIL_SOURCE=demo in .env the app reads synthetic emails instead of Microsoft 365.');

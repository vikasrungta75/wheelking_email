import pg from 'pg';
import { migrations } from './migrations';

pg.types.setTypeParser(20, (v) => parseInt(v, 10));
pg.types.setTypeParser(1700, (v) => parseFloat(v));
pg.types.setTypeParser(1082, (v) => v);

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
	if (!pool) {
		const url = process.env.DATABASE_URL;
		if (!url) throw new Error('DATABASE_URL is not configured (see .env.example)');
		const local = /localhost|127\.0\.0\.1/.test(url) || /sslmode=disable/.test(url);
		pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX || 6), ssl: local ? undefined : { rejectUnauthorized: false } });
		pool.on('error', (e) => console.error('[db]', e.message));
	}
	return pool;
}

export async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
	return (await getPool().query(text, params as any[])).rows as T[];
}

export async function one<T = any>(text: string, params: unknown[] = []): Promise<T | null> {
	return (await q<T>(text, params))[0] ?? null;
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
	const c = await getPool().connect();
	try {
		await c.query('begin');
		const out = await fn(c);
		await c.query('commit');
		return out;
	} catch (e) {
		await c.query('rollback');
		throw e;
	} finally {
		c.release();
	}
}

/** Creates or upgrades the tables. Idempotent, guarded by an advisory lock. */
export async function ensureSchema() {
	const c = await getPool().connect();
	try {
		await c.query('select pg_advisory_lock(941771)');
		await c.query('create table if not exists schema_migrations (id text primary key, applied_at timestamptz not null default now())');
		const done = new Set((await c.query('select id from schema_migrations')).rows.map((r) => r.id));
		// a database from the old version (v1) has its own tables and migration ids; refuse it with a clear message
		if (!done.has(migrations[0].id) && (await c.query("select 1 from information_schema.tables where table_schema='public' and table_name in ('users','issues','emails')")).rowCount) {
			throw new Error('This database already holds tables from an older version of the app. Point DATABASE_URL in .env at a new, empty database (for example wkmail_v2) and start again. Nothing was changed.');
		}
		for (const m of migrations) {
			if (done.has(m.id)) continue;
			await c.query('begin');
			try {
				await c.query(m.sql);
				await c.query('insert into schema_migrations (id) values ($1)', [m.id]);
				await c.query('commit');
				console.log(`[db] applied ${m.id}`);
			} catch (e) {
				await c.query('rollback');
				throw e;
			}
		}
	} finally {
		await c.query('select pg_advisory_unlock(941771)').catch(() => {});
		c.release();
	}
}

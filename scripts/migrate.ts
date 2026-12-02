import '../server/env';
import { ensureSchema, getPool } from '../server/db';
import { seedAll } from '../server/setup';
await ensureSchema();
await seedAll();
console.log('Database ready.');
await getPool().end();

import '../server/env';
import { ensureSchema, getPool } from '../server/db';
import { seedDefaults } from '../server/setup';
await ensureSchema();
await seedDefaults();
console.log('Database ready.');
await getPool().end();

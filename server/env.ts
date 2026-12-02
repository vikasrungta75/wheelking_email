/** Loads .env (or the file named in ENV_FILE) into process.env before anything else reads it. */
import fs from 'node:fs';
import path from 'node:path';

const envFile = process.env.ENV_FILE || path.resolve('.env');
if (fs.existsSync(envFile)) {
	try {
		(process as any).loadEnvFile(envFile);
	} catch (e: any) {
		console.error(`[env] could not read ${envFile}: ${e.message}`);
	}
}
export {};

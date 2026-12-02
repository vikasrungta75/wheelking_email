/**
 * Settings saved in the database (Settings pages). Each group has defaults; .env values are used where a
 * group is not saved yet. Read through `getSettings()`; cached for 15 seconds.
 */
import { q } from './db';
import { decrypt, encrypt } from './crypto';

export interface GeneralSettings {
	orgName: string;
	timezone: string;
	internalDomains: string[];
	/** senders whose mail is treated as system-generated reports */
	systemSenders: string[];
}
export interface SyncSettings {
	/** days of history to read and analyse */
	lookbackDays: number;
	intervalMinutes: number;
	/** Outlook well-known folders read in each mailbox */
	folders: string[];
}
export interface MicrosoftSettings { tenantId: string; clientId: string; clientSecretEnc: string }
export type AiProvider = 'anthropic' | 'gemini' | 'rules';
export interface AiSettings {
	provider: AiProvider;
	/** model for thread analysis and naming new report types */
	model: string;
	/** model for the daily briefing and Ask (can be stronger); empty = same as model */
	digestModel: string;
	anthropicKeyEnc: string;
	geminiKeyEnc: string;
	analyseThreads: boolean;
	describeNewReports: boolean;
	/** stop calling the AI for the day after this many calls (cost guard) */
	dailyCallCap: number;
}
export interface AlertSettings {
	persistentDays: number;
	spikeFactor: number;
	spikeMin: number;
	silentHours: number;
	redThreads: boolean;
	watchWords: string[];
}
export interface DigestSettings { enabled: boolean; hour: number }
export interface RetentionSettings { keepDays: number }

export interface AllSettings {
	general: GeneralSettings;
	sync: SyncSettings;
	microsoft: MicrosoftSettings;
	ai: AiSettings;
	alerts: AlertSettings;
	digest: DigestSettings;
	retention: RetentionSettings;
}

const env = (k: string, d = '') => process.env[k] || d;

export function defaults(): AllSettings {
	const provider = (env('AI_PROVIDER', 'anthropic') as AiProvider);
	return {
		general: {
			orgName: 'Wheel King TransHaul',
			timezone: 'America/Toronto',
			internalDomains: ['wheelkingtranshaul.com', 'mandmcarriers.com', 'wheelkinglogistics.com'],
			systemSenders: ['reports@wheelkingtranshaul.com'],
		},
		sync: { lookbackDays: 90, intervalMinutes: 5, folders: ['inbox', 'sentitems'] },
		microsoft: { tenantId: env('MS_TENANT_ID'), clientId: env('MS_CLIENT_ID'), clientSecretEnc: '' },
		ai: {
			provider: ['anthropic', 'gemini', 'rules'].includes(provider) ? provider : 'anthropic',
			model: provider === 'gemini' ? env('GEMINI_MODEL', 'gemini-3.8-flash') : env('ANTHROPIC_MODEL', 'claude-haiku-5-5'),
			digestModel: '',
			anthropicKeyEnc: '',
			geminiKeyEnc: '',
			analyseThreads: true,
			describeNewReports: true,
			dailyCallCap: 3000,
		},
		alerts: { persistentDays: 7, spikeFactor: 2, spikeMin: 10, silentHours: 48, redThreads: true, watchWords: ['lawsuit', 'legal action', 'claim', 'damage', 'cancel', 'terminate', 'penalty', 'chargeback', 'escalate', 'unacceptable', 'theft', 'accident'] },
		digest: { enabled: true, hour: 7 },
		retention: { keepDays: 0 },
	};
}

let cache: { at: number; value: AllSettings } | null = null;

export async function getSettings(fresh = false): Promise<AllSettings> {
	if (!fresh && cache && Date.now() - cache.at < 15_000) return cache.value;
	const d = defaults();
	const rows = await q<{ key: string; value: any }>('select key, value from settings');
	const out: any = { ...d };
	for (const r of rows) if (r.key in d) out[r.key] = { ...(d as any)[r.key], ...r.value };
	cache = { at: Date.now(), value: out };
	return out;
}

export async function saveSettings<K extends keyof AllSettings>(key: K, patch: Partial<AllSettings[K]>, by?: string) {
	const cur = (await getSettings(true))[key];
	const value = { ...cur, ...patch };
	await q(`insert into settings (key, value, updated_at, updated_by) values ($1,$2,now(),$3)
		on conflict (key) do update set value=excluded.value, updated_at=now(), updated_by=excluded.updated_by`, [key, value, by || null]);
	cache = null;
	return value;
}

/** Secrets: saved encrypted; .env is the fallback. */
export async function secret(name: 'anthropic' | 'gemini' | 'msClientSecret'): Promise<string> {
	const s = await getSettings();
	const blob = name === 'anthropic' ? s.ai.anthropicKeyEnc : name === 'gemini' ? s.ai.geminiKeyEnc : s.microsoft.clientSecretEnc;
	if (blob) {
		try { return decrypt(blob); } catch { /* wrong ENCRYPTION_KEY */ }
	}
	return name === 'anthropic' ? env('ANTHROPIC_API_KEY') : name === 'gemini' ? env('GEMINI_API_KEY') : env('MS_CLIENT_SECRET');
}
export const sealSecret = (v: string) => (v ? encrypt(v) : '');

export async function audit(user: string | null | undefined, action: string, detail = '') {
	await q('insert into audit_log (user_email, action, detail) values ($1,$2,$3)', [user || null, action, detail.slice(0, 2000)]).catch(() => {});
}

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
	/** time zone of the dates in exported CSV files (the sample exports are in UTC) */
	importTimezone: string;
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
	/** the AI reads every report email too (rules first, then the AI checks and adds what the rules missed) */
	readReports: boolean;
	/** model for reading report emails; empty = same as model */
	reportModel: string;
	/** report emails older than this many days (before the newest email) are left to the rules */
	readBackDays: number;
	/** AI calls made at the same time when catching up */
	concurrency: number;
	/** used when the main provider fails, is busy or out of credit */
	fallbackProvider: 'gemini' | 'anthropic' | 'none';
	fallbackModel: string;
}
export interface AlertSettings {
	persistentDays: number;
	spikeFactor: number;
	spikeMin: number;
	silentHours: number;
	redThreads: boolean;
	watchWords: string[];
	/** stuck-item alerts for every exception report (all reports equally important) or only those marked "alert" */
	allReports: boolean;
	/** one alert per report per day listing the items that crossed the threshold, instead of one per item */
	groupByReport: boolean;
	/** status lists (reports expected to list the same item every day) raise no stuck-item alerts */
	skipStatusLists: boolean;
}
export interface DigestSettings { enabled: boolean; hour: number }
/** Email content is kept for keepDays (at most 90); the analysis (report lines, conversation analysis, trends) is kept for good. */
export interface RetentionSettings { keepDays: number }
export const MAX_EMAIL_DAYS = 90;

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
			importTimezone: env('IMPORT_TIMEZONE', 'UTC'),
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
			dailyCallCap: Number(env('AI_DAILY_CALL_CAP', '5000')),
			readReports: env('AI_READ_REPORTS', 'true') !== 'false',
			reportModel: '',
			readBackDays: Number(env('AI_READ_BACK_DAYS', '2')),
			concurrency: 4,
			fallbackProvider: provider === 'gemini' ? 'anthropic' : 'gemini',
			fallbackModel: provider === 'gemini' ? env('ANTHROPIC_MODEL', 'claude-haiku-5-5') : env('GEMINI_MODEL', 'gemini-3.8-flash'),
		},
		alerts: { persistentDays: 7, spikeFactor: 2, spikeMin: 10, silentHours: 48, redThreads: true, watchWords: ['lawsuit', 'legal action', 'claim', 'damage', 'cancel', 'terminate', 'penalty', 'chargeback', 'escalate', 'unacceptable', 'theft', 'accident'], allReports: true, groupByReport: true, skipStatusLists: true },
		digest: { enabled: true, hour: 7 },
		retention: { keepDays: 90 },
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

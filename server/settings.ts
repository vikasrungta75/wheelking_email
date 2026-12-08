/**
 * Admin settings (Admin → Settings), stored in the settings table, one row per group. Defaults below;
 * .env supplies secrets and first-run values. Read through getSettings() (cached for 10 seconds).
 */
import { DEFAULT_VEHICLE_PATTERNS } from './vehicles';
import { q } from './db';
import { decrypt, encrypt } from './crypto';

export type Level = 'Critical' | 'High' | 'Medium' | 'Low';
export const LEVELS: Level[] = ['Critical', 'High', 'Medium', 'Low'];
export type WorkingType = 'positive_feedback' | 'sla_met' | 'resolved_confirmed' | 'clean_handling';
export const WORKING_TYPES: WorkingType[] = ['positive_feedback', 'sla_met', 'resolved_confirmed', 'clean_handling'];
export type AiProvider = 'anthropic' | 'gemini' | 'offline';

export interface AllSettings {
	general: { orgName: string; timezone: string };
	analysis: {
		intervalMinutes: number;
		/** 1 or 2: D only, or D and D-1 */
		windowDays: number;
		confidenceThreshold: number;
		maxThreadTokens: number;
		concurrency: number;
		folders: string[];
		/** how far back to look for emails missed during an outage, to log them as skipped_out_of_window */
		outageLookbackDays: number;
	};
	ai: {
		provider: AiProvider;
		model: string;
		criticModel: string;
		/** Used when the main provider fails (outage, overload, quota, bad key). 'none' = no fallback. */
		fallbackProvider: 'none' | 'anthropic' | 'gemini';
		fallbackModel: string;
		fallbackCriticModel: string;
		anthropicKeyEnc: string;
		geminiKeyEnc: string;
		anthropicBaseUrl: string;
		geminiBaseUrl: string;
		/** data residency note shown to admins; the base URL decides where calls actually go */
		region: string;
		dailyCallCap: number;
		/** USD per million tokens */
		prices: Record<string, { in: number; out: number }>;
	};
	criticality: {
		definitions: Record<Level, { meaning: string; examples: string }>;
		keyAccountRule: boolean;
		repeatRule: boolean;
		/** raise when the same customer / vehicle / party already has this many open issues */
		repeatOpenThreshold: number;
		repeatLookbackDays: number;
		followupRule: boolean;
		/** raise from this email number on the same thread without resolution (3 = third email) */
		followupThreshold: number;
	};
	matrix: { offenderThreshold: number; customerThreshold: number; vehicleThreshold: number; recentMonths: number; improvingRatio: number; worseningRatio: number };
	vehicles: { patterns: string[] };
	exclusions: { senders: string[]; domains: string[]; subjects: string[]; bodyPatterns: string[] };
	alerts: {
		emailEnabled: boolean;
		teamsEnabled: boolean;
		levels: Level[];
		adminEmails: string[];
		globalTeamsWebhookEnc: string;
		quietHours: { enabled: boolean; start: string; end: string };
		criticalIgnoresQuietHours: boolean;
		/** notify the department head when a High issue has been open with no owner this many hours (0 = off) */
		highUnownedHours: number;
		smtp: { host: string; port: number; secure: boolean; user: string; passEnc: string; from: string };
	};
	working: { enabledTypes: WorkingType[]; threshold: number };
	grounding: {
		criticEnabled: boolean;
		reviewUnverifiedEntities: boolean;
		autoApproveFromEmail: boolean;
		/** minimum word overlap (0–1) to accept an evidence quote that differs only in spacing or punctuation */
		evidenceMatchMin: number;
		metricThresholds: { evidenceMatchMin: number; entityResolutionMin: number; criticRejectionMax: number; entityConfirmationMax: number; falsePositiveMax: number };
	};
	microsoft: { tenantId: string; clientId: string; clientSecretEnc: string };
	sso: { enabled: boolean; tenantId: string; clientId: string; clientSecretEnc: string; allowLocalLogin: boolean };
	retention: { auditDays: number; runDays: number; errorDays: number; emailLogDays: number; threadCacheHours: number; verificationDays: number };
	permissions: { exportRoles: string[] };
}

const env = (k: string, d = '') => process.env[k] || d;

export function defaults(): AllSettings {
	const provider = (['anthropic', 'gemini', 'offline'].includes(env('AI_PROVIDER')) ? env('AI_PROVIDER') : 'offline') as AiProvider;
	const fb = env('AI_FALLBACK_PROVIDER', 'none');
	const fallback = (['anthropic', 'gemini'].includes(fb) && fb !== provider ? fb : 'none') as 'none' | 'anthropic' | 'gemini';
	return {
		general: { orgName: 'Wheel King TransHaul', timezone: env('TIMEZONE', 'America/Toronto') },
		analysis: { intervalMinutes: 15, windowDays: 2, confidenceThreshold: 0.6, maxThreadTokens: 6000, concurrency: 4, folders: ['inbox', 'sentitems'], outageLookbackDays: 7 },
		ai: {
			provider,
			model: provider === 'gemini' ? env('GEMINI_MODEL', 'gemini-3.8-flash') : env('ANTHROPIC_MODEL', 'claude-haiku-5-5'),
			criticModel: provider === 'gemini' ? env('GEMINI_CRITIC_MODEL', 'gemini-3.8-flash') : env('ANTHROPIC_CRITIC_MODEL', 'claude-haiku-5-5'),
			fallbackProvider: fallback,
			fallbackModel: fallback === 'gemini' ? env('GEMINI_MODEL', 'gemini-3.8-flash') : env('ANTHROPIC_MODEL', 'claude-haiku-5-5'),
			fallbackCriticModel: fallback === 'gemini' ? env('GEMINI_CRITIC_MODEL', 'gemini-3.8-flash') : env('ANTHROPIC_CRITIC_MODEL', 'claude-haiku-5-5'),
			anthropicKeyEnc: '',
			geminiKeyEnc: '',
			anthropicBaseUrl: env('ANTHROPIC_BASE_URL', 'https://api.anthropic.com'),
			geminiBaseUrl: env('GEMINI_BASE_URL', 'https://generativelanguage.googleapis.com'),
			region: env('AI_REGION', ''),
			dailyCallCap: Number(env('AI_DAILY_CALL_CAP', '20000')) || 20000,
			prices: {
				'claude-haiku-5-5': { in: 1, out: 5 },
				'claude-sonnet-5-5': { in: 3, out: 15 },
				'claude-opus-5-5': { in: 15, out: 75 },
				'gemini-3.8-flash': { in: 0.3, out: 2.5 },
				'gemini-3.5-flash-lite': { in: 0.1, out: 0.4 },
			},
		},
		criticality: {
			definitions: {
				Critical: { meaning: 'Immediate risk to safety, the law, a key customer or significant money. Act today.', examples: 'Accident or injury; cargo theft or damage; vehicle stuck with time-critical load; DOT / MTO / police action or out-of-service order; border or customs hold on a time-critical load; customer threatening to terminate or escalate to their senior management; large payment block' },
				High: { meaning: 'Customer-impacting failure or SLA breach. Act within 24h.', examples: 'Delivery delay with SLA breach; repeated complaint; billing dispute; breakdown without cargo risk; missed pickup' },
				Medium: { meaning: "Problem that needs follow-up but isn't urgent.", examples: 'Document/POD missing; invoice query; minor delay; vendor follow-up' },
				Low: { meaning: 'Minor issue or request. Track only.', examples: 'Information request with an implied problem; small discrepancy' },
			},
			keyAccountRule: true,
			repeatRule: true,
			repeatOpenThreshold: 2,
			repeatLookbackDays: 30,
			followupRule: true,
			followupThreshold: 3,
		},
		matrix: { offenderThreshold: 3, customerThreshold: 3, vehicleThreshold: 2, recentMonths: 3, improvingRatio: 0.8, worseningRatio: 1.2 },
		vehicles: {
			patterns: [...DEFAULT_VEHICLE_PATTERNS],
		},
		exclusions: {
			// report systems send from noreply@ addresses, so those are analysed; only bounces are skipped
			senders: ['mailer-daemon@', 'postmaster@'],
			domains: [],
			subjects: ['^automatic reply', '^out of office', '^undeliverable', '\\bOTP\\b', '\\bnewsletter\\b', '\\bunsubscribe\\b'],
			bodyPatterns: [],
		},
		alerts: {
			emailEnabled: false,
			teamsEnabled: false,
			levels: ['Critical'],
			adminEmails: [],
			globalTeamsWebhookEnc: '',
			quietHours: { enabled: false, start: '22:00', end: '07:00' },
			criticalIgnoresQuietHours: true,
			highUnownedHours: 0,
			smtp: { host: env('SMTP_HOST'), port: Number(env('SMTP_PORT', '587')), secure: false, user: env('SMTP_USER'), passEnc: '', from: env('SMTP_FROM') },
		},
		working: { enabledTypes: [...WORKING_TYPES], threshold: 0.6 },
		grounding: {
			criticEnabled: true,
			reviewUnverifiedEntities: false,
			// customers, equipment and people named in email are added to the masters automatically (no separate approval)
			autoApproveFromEmail: true,
			evidenceMatchMin: 0.9,
			metricThresholds: { evidenceMatchMin: 0.9, entityResolutionMin: 0.7, criticRejectionMax: 0.2, entityConfirmationMax: 0.3, falsePositiveMax: 0.1 },
		},
		microsoft: { tenantId: env('MS_TENANT_ID'), clientId: env('MS_CLIENT_ID'), clientSecretEnc: '' },
		sso: { enabled: env('SSO_ENABLED') === 'true', tenantId: env('SSO_TENANT_ID', env('MS_TENANT_ID')), clientId: env('SSO_CLIENT_ID'), clientSecretEnc: '', allowLocalLogin: true },
		retention: { auditDays: 180, runDays: 30, errorDays: 30, emailLogDays: 30, threadCacheHours: 48, verificationDays: 90 },
		permissions: { exportRoles: ['admin', 'management', 'dept_head'] },
	};
}

let cache: { at: number; value: AllSettings } | null = null;
export const resetSettingsCache = () => { cache = null; };

function merge(base: any, patch: any): any {
	if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch ?? base;
	const out: any = { ...base };
	for (const [k, v] of Object.entries(patch)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && base?.[k] && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], v) : v;
	return out;
}

export async function getSettings(fresh = false): Promise<AllSettings> {
	if (!fresh && cache && Date.now() - cache.at < 10_000) return cache.value;
	const d: any = defaults();
	for (const r of await q<{ key: string; value: any }>('select key, value from settings')) if (r.key in d) d[r.key] = merge(d[r.key], r.value);
	cache = { at: Date.now(), value: d };
	return d;
}

export async function saveSettings<K extends keyof AllSettings>(key: K, patch: Partial<AllSettings[K]>, by: string) {
	const cur = (await getSettings(true))[key];
	const value = merge(cur, patch);
	await q(`insert into settings (key, value, updated_at, updated_by) values ($1,$2,now(),$3)
		on conflict (key) do update set value=excluded.value, updated_at=now(), updated_by=excluded.updated_by`, [key, value, by]);
	cache = null;
	return { before: cur, after: value };
}

export type SecretName = 'anthropic' | 'gemini' | 'msClientSecret' | 'ssoClientSecret' | 'smtpPass' | 'teamsGlobal';
export async function secret(name: SecretName): Promise<string> {
	const s = await getSettings();
	const blob = { anthropic: s.ai.anthropicKeyEnc, gemini: s.ai.geminiKeyEnc, msClientSecret: s.microsoft.clientSecretEnc, ssoClientSecret: s.sso.clientSecretEnc || s.microsoft.clientSecretEnc, smtpPass: s.alerts.smtp.passEnc, teamsGlobal: s.alerts.globalTeamsWebhookEnc }[name];
	if (blob) {
		try { return decrypt(blob); } catch { /* ENCRYPTION_KEY changed */ }
	}
	return { anthropic: env('ANTHROPIC_API_KEY'), gemini: env('GEMINI_API_KEY'), msClientSecret: env('MS_CLIENT_SECRET'), ssoClientSecret: env('SSO_CLIENT_SECRET', env('MS_CLIENT_SECRET')), smtpPass: env('SMTP_PASS'), teamsGlobal: env('TEAMS_WEBHOOK_URL') }[name];
}
export const seal = (v: string) => (v ? encrypt(v) : '');
export const unseal = (v: string) => { try { return v ? decrypt(v) : ''; } catch { return ''; } };

/** Settings as shown to the browser: secrets replaced by "is set" flags. */
export function publicSettings(s: AllSettings) {
	const strip = (o: any): any => {
		if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
		const out: any = {};
		for (const [k, v] of Object.entries(o)) {
			if (k.endsWith('Enc')) out[`${k.slice(0, -3)}Set`] = !!v;
			else out[k] = strip(v);
		}
		return out;
	};
	const p = strip(s);
	p.ai.anthropicKeySet = p.ai.anthropicKeySet || !!process.env.ANTHROPIC_API_KEY;
	p.ai.geminiKeySet = p.ai.geminiKeySet || !!process.env.GEMINI_API_KEY;
	p.microsoft.clientSecretSet = p.microsoft.clientSecretSet || !!process.env.MS_CLIENT_SECRET;
	return p;
}

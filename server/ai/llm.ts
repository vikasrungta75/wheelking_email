/**
 * One interface to the language model: Claude (Anthropic) or Gemini (Google), chosen in Admin → Settings → AI,
 * with an "offline" provider (keyword rules, no network) for demos and tests.
 *
 * Every call: text is redacted first; tokens and cost are logged per run and mailbox; a daily call cap stops
 * runaway cost; quota or key errors pause that provider for a while instead of failing every email, and calls go to
 * the fallback provider (Settings → AI) when one is set.
 * Data residency: the base URL setting decides where calls go (for example a regional gateway or proxy).
 * Both APIs are used on commercial terms that do not train on customer data.
 */
import { q, one } from '../db';
import { getSettings, secret } from '../settings';
import { redact } from '../mail/text';
import { logError } from '../audit';
import { offlineExtract, offlineCritic } from './offline';

export interface CallContext { runId?: number | null; mailboxId?: number | null }
export interface JsonCall { purpose: 'extract' | 'critic' | 'test' | 'eval'; system: string; prompt: string; schema: object; model?: string; maxTokens?: number; ctx?: CallContext }
export interface JsonResult<T> { data: T; model: string; tokensIn: number; tokensOut: number; cost: number }

export class AiUnavailable extends Error {}

/** Tests replace the model with a function. */
type Override = (c: JsonCall) => Promise<any> | any;
let override: Override | null = null;
export const setTestModel = (fn: Override | null) => { override = fn; };

/** Import can force the offline rules engine for a fast, free first pass over a large backlog. */
let providerOverride: 'offline' | null = null;
export const setProviderOverride = (p: 'offline' | null) => { providerOverride = p; };

/** Each provider is paused on its own, so an outage at one switches calls to the fallback without stopping the other. */
const paused: Record<string, { until: number; reason: string }> = {};
const pauseFor = (provider: string, ms: number, reason: string) => { paused[provider] = { until: Date.now() + ms, reason }; };
const pausedInfo = (provider: string) => (paused[provider] && paused[provider].until > Date.now() ? paused[provider] : null);
let lastFallback: { at: string; reason: string } | null = null;
export const aiStatus = async () => {
	const s = await getSettings();
	const p = pausedInfo(s.ai.provider), f = s.ai.fallbackProvider !== 'none' ? pausedInfo(s.ai.fallbackProvider) : null;
	return {
		provider: s.ai.provider, model: s.ai.model, fallbackProvider: s.ai.fallbackProvider, fallbackModel: s.ai.fallbackModel,
		pausedUntil: p ? new Date(p.until).toISOString() : null, reason: p?.reason || '',
		fallbackPausedUntil: f ? new Date(f.until).toISOString() : null, fallbackReason: f?.reason || '',
		lastFallback,
	};
};
export const clearAiPause = () => { for (const k of Object.keys(paused)) delete paused[k]; };

async function callsToday() {
	return (await one<{ n: number }>("select count(*)::int n from llm_usage where at > date_trunc('day', now())"))?.n || 0;
}

async function record(provider: string, model: string, purpose: string, tin: number, tout: number, ctx?: CallContext) {
	const s = await getSettings();
	const price = s.ai.prices[model] || { in: 0, out: 0 };
	const cost = (tin * price.in + tout * price.out) / 1_000_000;
	await q('insert into llm_usage (run_id, mailbox_id, provider, model, purpose, tokens_in, tokens_out, cost) values ($1,$2,$3,$4,$5,$6,$7,$8)',
		[ctx?.runId || null, ctx?.mailboxId || null, provider, model, purpose, tin, tout, cost]).catch(() => {});
	return cost;
}

function parseJsonLoose(text: string): any {
	const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
	try { return JSON.parse(t); } catch { /* next */ }
	const m = t.match(/\{[\s\S]*\}/);
	if (m) return JSON.parse(m[0]);
	throw new Error('The model did not return JSON');
}

async function post(url: string, headers: Record<string, string>, body: unknown, label: string, provider: string): Promise<any> {
	for (let i = 0; i < 4; i++) {
		let res: Response;
		try {
			res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
		} catch (e: any) {
			if (i === 3) throw new Error(`${label}: ${e.message}`);
			await new Promise((r) => setTimeout(r, 2000 * 2 ** i));
			continue;
		}
		const data: any = await res.json().catch(() => ({}));
		const msg = data?.error?.message || res.statusText;
		if (res.status === 429 || res.status === 529 || res.status >= 500) {
			const retry = Number(res.headers.get('retry-after') || 0);
			if (i === 3 || retry > 60) { const reason = `${label} ${res.status}: ${msg}`; pauseFor(provider, Math.max(retry, 300) * 1000, reason); throw new AiUnavailable(reason); }
			await new Promise((r) => setTimeout(r, Math.max(2000 * 2 ** i, retry * 1000)));
			continue;
		}
		if (res.status === 401 || res.status === 403) { pauseFor(provider, 900_000, `${label} rejected the API key`); throw new AiUnavailable(`${label} rejected the API key (${msg})`); }
		if (res.status === 400 && /credit|billing|quota/i.test(msg)) { pauseFor(provider, 3600_000, msg); throw new AiUnavailable(`${label}: ${msg}`); }
		if (!res.ok) throw new Error(`${label} ${res.status}: ${msg}`);
		return data;
	}
}

export async function aiJson<T = any>(c: JsonCall): Promise<JsonResult<T>> {
	const s = await getSettings();
	const prompt = redact(c.prompt);
	if (override) {
		const data = await override({ ...c, prompt });
		return { data, model: 'test', tokensIn: 0, tokensOut: 0, cost: 0 };
	}
	const provider = providerOverride || s.ai.provider;
	if (provider === 'offline') {
		const data = (c.purpose === 'critic' ? offlineCritic(prompt) : offlineExtract(prompt)) as T;
		await record('offline', 'offline-rules', c.purpose, 0, 0, c.ctx);
		return { data, model: 'offline-rules', tokensIn: 0, tokensOut: 0, cost: 0 };
	}
	if ((await callsToday()) >= s.ai.dailyCallCap) throw new AiUnavailable(`Daily AI call limit reached (${s.ai.dailyCallCap})`);
	const critic = c.purpose === 'critic';
	const primaryModel = c.model || (critic ? s.ai.criticModel : s.ai.model);
	try {
		return await callProvider<T>(provider, primaryModel, c, prompt);
	} catch (e: any) {
		const fb = s.ai.fallbackProvider;
		// a reply that was not valid JSON is handled by the caller's retry; anything else (outage, overload, quota, key) fails over
		if (fb === 'none' || fb === provider || /did not return JSON/.test(e.message)) throw e;
		const fbModel = critic ? s.ai.fallbackCriticModel : s.ai.fallbackModel;
		lastFallback = { at: new Date().toISOString(), reason: e.message };
		await logError('llm', `Falling back to ${fb} (${fbModel}): ${e.message}`, { purpose: c.purpose, primary: `${provider}/${primaryModel}` }, c.ctx?.runId, 'warn');
		return await callProvider<T>(fb, fbModel, c, prompt);
	}
}

async function callProvider<T>(provider: 'anthropic' | 'gemini', model: string, c: JsonCall, prompt: string): Promise<JsonResult<T>> {
	const s = await getSettings();
	const p = pausedInfo(provider);
	if (p) throw new AiUnavailable(`${provider} paused until ${new Date(p.until).toISOString()}: ${p.reason}`);
	const key = await secret(provider);
	if (!key) throw new AiUnavailable(`No API key for ${provider} (Admin → Settings → AI)`);
	try {
		if (provider === 'anthropic') {
			const data = await post(`${s.ai.anthropicBaseUrl.replace(/\/$/, '')}/v1/messages`, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, {
				model, max_tokens: c.maxTokens || 3000, temperature: 0,
				system: [{ type: 'text', text: c.system, cache_control: { type: 'ephemeral' } }],
				tools: [{ name: 'record', description: 'Record the result.', input_schema: c.schema }],
				tool_choice: { type: 'tool', name: 'record' },
				messages: [{ role: 'user', content: prompt }],
			}, 'Claude', provider);
			const tin = (data.usage?.input_tokens || 0) + (data.usage?.cache_read_input_tokens || 0) + (data.usage?.cache_creation_input_tokens || 0);
			const tout = data.usage?.output_tokens || 0;
			const cost = await record('anthropic', model, c.purpose, tin, tout, c.ctx);
			const tool = (data.content || []).find((x: any) => x.type === 'tool_use');
			const out = tool ? tool.input : parseJsonLoose((data.content || []).map((x: any) => x.text || '').join(''));
			return { data: out, model, tokensIn: tin, tokensOut: tout, cost };
		}
		const data = await post(`${s.ai.geminiBaseUrl.replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, {
			systemInstruction: { parts: [{ text: c.system }] },
			contents: [{ role: 'user', parts: [{ text: `${prompt}\n\nAnswer with one JSON object that follows this JSON schema exactly:\n${JSON.stringify(c.schema)}` }] }],
			generationConfig: { responseMimeType: 'application/json', temperature: 0, maxOutputTokens: c.maxTokens || 3000 },
		}, 'Gemini', provider);
		const tin = data.usageMetadata?.promptTokenCount || 0;
		const tout = data.usageMetadata?.candidatesTokenCount || 0;
		const cost = await record('gemini', model, c.purpose, tin, tout, c.ctx);
		return { data: parseJsonLoose((data.candidates?.[0]?.content?.parts || []).map((x: any) => x.text || '').join('')), model, tokensIn: tin, tokensOut: tout, cost };
	} catch (e: any) {
		await logError('llm', e.message, { purpose: c.purpose, provider, model }, c.ctx?.runId);
		throw e;
	}
}

export async function listModels(provider: 'anthropic' | 'gemini', keyIn?: string) {
	const s = await getSettings();
	const key = keyIn || (await secret(provider));
	if (!key) throw new Error('Enter the API key first');
	if (provider === 'anthropic') {
		const res = await fetch(`${s.ai.anthropicBaseUrl.replace(/\/$/, '')}/v1/models?limit=100`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } });
		const d: any = await res.json();
		if (!res.ok) throw new Error(d?.error?.message || `Claude ${res.status}`);
		return (d.data || []).map((m: any) => ({ id: m.id, label: m.display_name || m.id }));
	}
	const res = await fetch(`${s.ai.geminiBaseUrl.replace(/\/$/, '')}/v1beta/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
	const d: any = await res.json();
	if (!res.ok) throw new Error(d?.error?.message || `Gemini ${res.status}`);
	return (d.models || []).filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name) && !/image|tts|audio|live|embedding/i.test(m.name))
		.map((m: any) => ({ id: String(m.name).replace(/^models\//, ''), label: m.displayName || m.name }));
}

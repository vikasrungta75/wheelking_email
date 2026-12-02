/**
 * The AI: Claude (Anthropic) or Gemini (Google), chosen with the model in Settings → AI. Both are called the same
 * way: `aiJson` for structured results (a JSON schema) and `aiText` for prose. "Rules only" turns the AI off; the
 * rules engine then fills in what it can.
 *
 * Every call: text is redacted first (card, bank, ID, password details), usage is logged (ai_usage), and a daily
 * cap stops calls once reached. Quota, credit and key errors pause the AI for a while instead of failing every call.
 */
import { q, one } from '../db';
import { getSettings, secret, type AiProvider } from '../settings';
import { redact } from '../mail/text';

export const PRESET_MODELS: Record<Exclude<AiProvider, 'rules'>, { id: string; label: string; note: string }[]> = {
	anthropic: [
		{ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', note: 'fastest and lowest cost: recommended for reading every conversation' },
		{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', note: 'stronger reasoning: good for the daily briefing' },
		{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5', note: 'most capable, highest cost' },
	],
	gemini: [
		{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', note: 'fast, low cost: recommended for reading every conversation' },
		{ id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: 'lowest cost, high volume' },
		{ id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)', note: 'stronger reasoning: good for the daily briefing' },
	],
};

/** Overridable for a company proxy or for tests (.env ANTHROPIC_BASE_URL, GEMINI_BASE_URL). */
const ANTHROPIC_URL = () => (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
const GEMINI_URL = () => (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');

export class AiPaused extends Error {}
type Provider = 'anthropic' | 'gemini';
const paused: Record<Provider, { until: number; error: string }> = { anthropic: { until: 0, error: '' }, gemini: { until: 0, error: '' } };
let lastError = '';
let lastFallback = '';
export const aiStatus = () => ({
	pausedUntil: Object.values(paused).some((p) => p.until > Date.now()) ? new Date(Math.max(...Object.values(paused).map((p) => p.until))).toISOString() : null,
	paused: Object.fromEntries(Object.entries(paused).filter(([, p]) => p.until > Date.now()).map(([k, p]) => [k, { until: new Date(p.until).toISOString(), error: p.error }])),
	lastError, lastFallback,
});
export const clearAiPause = () => { for (const p of Object.values(paused)) { p.until = 0; p.error = ''; } lastError = ''; };

export async function aiAvailable(): Promise<boolean> {
	const s = await getSettings();
	if (s.ai.provider === 'rules') return false;
	return !!(await secret(s.ai.provider)) || (s.ai.fallbackProvider !== 'none' && !!(await secret(s.ai.fallbackProvider)));
}

async function callsToday(): Promise<number> {
	const r = await one<{ n: number }>("select count(*)::int n from ai_usage where at > date_trunc('day', now())");
	return r?.n || 0;
}

interface CallOpts { purpose: string; system: string; prompt: string; model?: string; maxTokens?: number; strong?: boolean; report?: boolean }
interface Prepared { provider: Provider; key: string; model: string; system: string; prompt: string }

/** The providers to try, in order: the main one, then the fallback (Settings → AI). */
async function plan(o: CallOpts): Promise<Prepared[]> {
	const s = await getSettings();
	if (s.ai.provider === 'rules') throw new AiPaused('The AI is turned off (Settings → AI: rules only)');
	if ((await callsToday()) >= s.ai.dailyCallCap) throw new AiPaused(`Daily AI call limit reached (${s.ai.dailyCallCap}, Settings → AI)`);
	const out: Prepared[] = [];
	const prompt = redact(o.prompt);
	const main = s.ai.provider as Provider;
	const mainModel = o.model || (o.strong && s.ai.digestModel) || (o.report && s.ai.reportModel) || s.ai.model;
	const k1 = await secret(main);
	if (k1 && paused[main].until <= Date.now()) out.push({ provider: main, key: k1, model: mainModel, system: o.system, prompt });
	const fb = s.ai.fallbackProvider;
	if (fb !== 'none' && fb !== main) {
		const k2 = await secret(fb);
		if (k2 && paused[fb].until <= Date.now()) out.push({ provider: fb, key: k2, model: s.ai.fallbackModel || PRESET_MODELS[fb][0].id, system: o.system, prompt });
	}
	if (!out.length) {
		const why = [main, fb !== 'none' ? fb : null].filter(Boolean).map((p) => paused[p as Provider].until > Date.now() ? `${label(p as Provider)} paused: ${paused[p as Provider].error}` : `no ${label(p as Provider)} API key`).join('; ');
		throw new AiPaused(`The AI is not available (${why}). Settings → AI`);
	}
	return out;
}
const label = (p: Provider) => (p === 'anthropic' ? 'Claude' : 'Gemini');

function pause(p: Provider, secs: number, msg: string) {
	paused[p] = { until: Date.now() + secs * 1000, error: msg };
	lastError = msg;
}

async function logUsage(provider: string, model: string, purpose: string, inTok = 0, outTok = 0) {
	await q('insert into ai_usage (provider, model, purpose, input_tokens, output_tokens) values ($1,$2,$3,$4,$5)', [provider, model, purpose, inTok || 0, outTok || 0]).catch(() => {});
}

async function post(url: string, headers: Record<string, string>, body: any, p: Provider): Promise<any> {
	const name = label(p);
	for (let i = 0; i < 4; i++) {
		const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
		const data: any = await res.json().catch(() => ({}));
		const msg = data?.error?.message || res.statusText;
		if (res.status === 429 || res.status === 529 || res.status >= 500) {
			const retry = Number(res.headers.get('retry-after') || 0);
			if (retry > 60 || i === 3) { pause(p, Math.max(retry, 300), `${name} ${res.status}: ${msg}`); throw new AiPaused(`${name} is busy or rate limited: ${msg}`); }
			await new Promise((r) => setTimeout(r, Math.max(2000 * 2 ** i, retry * 1000)));
			continue;
		}
		if (res.status === 401 || res.status === 403) { pause(p, 900, `${name} rejected the API key`); throw new AiPaused(`${name} rejected the API key (${res.status}: ${msg})`); }
		if ((res.status === 400 || res.status === 402) && /credit|billing|quota|spend|balance/i.test(msg)) { pause(p, 3600, msg); throw new AiPaused(`${name}: ${msg}`); }
		if (res.status === 404 && /model/i.test(msg)) { pause(p, 900, `${name}: ${msg}`); throw new AiPaused(`${name}: ${msg} (check the model in Settings → AI)`); }
		if (!res.ok) throw new Error(`${name} ${res.status}: ${msg}`);
		return data;
	}
}

/** Tries the main provider, then the fallback. A failure of the main provider that is not about the request itself moves on. */
async function withFallback<T>(o: CallOpts, run: (p: Prepared) => Promise<T>): Promise<T> {
	const tries = await plan(o);
	let err: any = null;
	for (let i = 0; i < tries.length; i++) {
		try {
			const r = await run(tries[i]);
			if (i > 0) lastFallback = `${new Date().toISOString()}: used ${label(tries[i].provider)} because ${label(tries[0].provider)} failed: ${String(err?.message || '').slice(0, 200)}`;
			return r;
		} catch (e: any) {
			err = e;
			if (!(e instanceof AiPaused) && !/ 5\d\d:|timeout|fetch failed|ECONN|ENOTFOUND|aborted/i.test(e.message || '')) throw e;
		}
	}
	throw err instanceof AiPaused ? err : new AiPaused(String(err?.message || err));
}

function parseJsonLoose(text: string): any {
	const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
	try { return JSON.parse(t); } catch { /* next */ }
	const m = t.match(/\{[\s\S]*\}/);
	if (m) return JSON.parse(m[0]);
	throw new Error('The AI did not return JSON');
}

/** Structured answer that follows `schema` (JSON Schema). */
export async function aiJson<T = any>(o: CallOpts & { schema: object }): Promise<{ data: T; model: string }> {
	return withFallback(o, async (p) => {
		if (p.provider === 'anthropic') {
			const data = await post(`${ANTHROPIC_URL()}/v1/messages`, { 'x-api-key': p.key, 'anthropic-version': '2023-06-01' }, {
				model: p.model,
				max_tokens: o.maxTokens || 2000,
				system: [{ type: 'text', text: p.system, cache_control: { type: 'ephemeral' } }],
				tools: [{ name: 'record', description: 'Record the result.', input_schema: o.schema }],
				tool_choice: { type: 'tool', name: 'record' },
				messages: [{ role: 'user', content: p.prompt }],
			}, 'anthropic');
			await logUsage('anthropic', p.model, o.purpose, data.usage?.input_tokens, data.usage?.output_tokens);
			const tool = (data.content || []).find((c: any) => c.type === 'tool_use');
			if (tool) return { data: tool.input, model: p.model };
			const text = (data.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
			return { data: parseJsonLoose(text), model: p.model };
		}
		const data = await post(`${GEMINI_URL()}/v1beta/models/${encodeURIComponent(p.model)}:generateContent`, { 'x-goog-api-key': p.key }, {
			systemInstruction: { parts: [{ text: p.system }] },
			contents: [{ role: 'user', parts: [{ text: `${p.prompt}\n\nAnswer with one JSON object that follows this JSON schema exactly:\n${JSON.stringify(o.schema)}` }] }],
			generationConfig: { responseMimeType: 'application/json', temperature: 0.1, maxOutputTokens: o.maxTokens || 2000 },
		}, 'gemini');
		await logUsage('gemini', p.model, o.purpose, data.usageMetadata?.promptTokenCount, data.usageMetadata?.candidatesTokenCount);
		const text = (data.candidates?.[0]?.content?.parts || []).map((x: any) => x.text || '').join('');
		return { data: parseJsonLoose(text), model: p.model };
	});
}

/** Prose answer (markdown). */
export async function aiText(o: CallOpts): Promise<{ text: string; model: string }> {
	return withFallback(o, async (p) => {
		if (p.provider === 'anthropic') {
			const data = await post(`${ANTHROPIC_URL()}/v1/messages`, { 'x-api-key': p.key, 'anthropic-version': '2023-06-01' }, {
				model: p.model, max_tokens: o.maxTokens || 2500, system: p.system, messages: [{ role: 'user', content: p.prompt }],
			}, 'anthropic');
			await logUsage('anthropic', p.model, o.purpose, data.usage?.input_tokens, data.usage?.output_tokens);
			return { text: (data.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n'), model: p.model };
		}
		const data = await post(`${GEMINI_URL()}/v1beta/models/${encodeURIComponent(p.model)}:generateContent`, { 'x-goog-api-key': p.key }, {
			systemInstruction: { parts: [{ text: p.system }] },
			contents: [{ role: 'user', parts: [{ text: p.prompt }] }],
			generationConfig: { temperature: 0.3, maxOutputTokens: o.maxTokens || 2500 },
		}, 'gemini');
		await logUsage('gemini', p.model, o.purpose, data.usageMetadata?.promptTokenCount, data.usageMetadata?.candidatesTokenCount);
		return { text: (data.candidates?.[0]?.content?.parts || []).map((x: any) => x.text || '').join(''), model: p.model };
	});
}

/** The models the provider offers this key (Settings → AI → Load models). */
export async function listModels(provider: 'anthropic' | 'gemini', keyIn?: string): Promise<{ id: string; label: string }[]> {
	const key = keyIn || (await secret(provider));
	if (!key) throw new Error('Enter the API key first');
	if (provider === 'anthropic') {
		const res = await fetch(`${ANTHROPIC_URL()}/v1/models?limit=100`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } });
		const data: any = await res.json();
		if (!res.ok) throw new Error(data?.error?.message || `Claude ${res.status}`);
		return (data.data || []).map((m: any) => ({ id: m.id, label: m.display_name || m.id }));
	}
	const res = await fetch(`${GEMINI_URL()}/v1beta/models?pageSize=200`, { headers: { 'x-goog-api-key': key } });
	const data: any = await res.json();
	if (!res.ok) throw new Error(data?.error?.message || `Gemini ${res.status}`);
	return (data.models || [])
		.filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name) && !/image|tts|audio|live|embedding|transcribe/i.test(m.name))
		.map((m: any) => ({ id: String(m.name).replace(/^models\//, ''), label: m.displayName || m.name }));
}

/** One small call to check the key and model (the main provider, or the one named). */
export async function testAi(only?: Provider): Promise<{ ok: boolean; model?: string; reply?: string; error?: string }> {
	clearAiPause();
	const s = await getSettings();
	try {
		const schema = { type: 'object', properties: { ok: { type: 'boolean' }, carrier_term: { type: 'string' } }, required: ['ok', 'carrier_term'] };
		const opts = { purpose: 'test', system: 'You check that an integration works.', prompt: 'Return ok=true and, in carrier_term, the trucking term for a proof of delivery document (3 letters).', schema, maxTokens: 200 };
		if (only && only !== s.ai.provider) {
			const key = await secret(only);
			if (!key) return { ok: false, error: `No ${label(only)} API key saved` };
			const model = s.ai.fallbackModel || PRESET_MODELS[only][0].id;
			const r = only === 'anthropic'
				? await post(`${ANTHROPIC_URL()}/v1/messages`, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, { model, max_tokens: 50, messages: [{ role: 'user', content: 'Reply with the 3-letter trucking term for a proof of delivery document.' }] }, 'anthropic')
				: await post(`${GEMINI_URL()}/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, { contents: [{ role: 'user', parts: [{ text: 'Reply with the 3-letter trucking term for a proof of delivery document.' }] }] }, 'gemini');
			const reply = only === 'anthropic' ? (r.content || []).map((c: any) => c.text || '').join('') : (r.candidates?.[0]?.content?.parts || []).map((x: any) => x.text || '').join('');
			await logUsage(only, model, 'test');
			return { ok: true, model, reply: reply.trim().slice(0, 40) };
		}
		const r = await aiJson<{ ok: boolean; carrier_term: string }>(opts);
		return { ok: !!r.data.ok, model: r.model, reply: r.data.carrier_term };
	} catch (e: any) {
		return { ok: false, error: e.message };
	}
}

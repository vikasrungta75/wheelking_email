import './_env';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { q } from '../server/db';
import { aiJson, aiStatus, clearAiPause } from '../server/ai/llm';
import { saveSettings } from '../server/settings';
import { resetDb, closeDb } from './helpers';

const realFetch = globalThis.fetch;
const calls: string[] = [];
let claudeDown = true;

before(async () => {
	process.env.ANTHROPIC_API_KEY = 'test-claude-key';
	process.env.GEMINI_API_KEY = 'test-gemini-key';
	await resetDb();
	await saveSettings('ai', { provider: 'anthropic', model: 'claude-haiku-5-5', criticModel: 'claude-haiku-5-5', fallbackProvider: 'gemini', fallbackModel: 'gemini-3.8-flash', fallbackCriticModel: 'gemini-3.8-flash' } as any, 'test');
	globalThis.fetch = (async (url: any) => {
		const u = String(url);
		calls.push(u.includes('anthropic') ? 'claude' : 'gemini');
		if (u.includes('anthropic')) {
			if (claudeDown) return new Response(JSON.stringify({ error: { message: 'Overloaded' } }), { status: 529, headers: { 'retry-after': '120' } });
			return new Response(JSON.stringify({ content: [{ type: 'tool_use', input: { ok: 'claude' } }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200 });
		}
		return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":"gemini"}' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } }), { status: 200 });
	}) as typeof fetch;
});
after(async () => { globalThis.fetch = realFetch; delete process.env.ANTHROPIC_API_KEY; delete process.env.GEMINI_API_KEY; await closeDb(); });

const call = () => aiJson<{ ok: string }>({ purpose: 'extract', system: 's', prompt: 'p', schema: { type: 'object' } });

test('Claude by default when it is up', async () => {
	claudeDown = false;
	const r = await call();
	assert.equal(r.data.ok, 'claude');
	assert.equal(r.model, 'claude-haiku-5-5');
});

test('an outage at Claude fails over to Gemini, and Claude is paused so later calls go straight to Gemini', async () => {
	claudeDown = true;
	calls.length = 0;
	const r = await call();
	assert.equal(r.data.ok, 'gemini');
	assert.equal(r.model, 'gemini-3.8-flash');
	assert.deepEqual(calls, ['claude', 'gemini']);
	const st = await aiStatus();
	assert.ok(st.pausedUntil, 'Claude paused');
	assert.ok(st.lastFallback);
	calls.length = 0;
	await call();
	assert.deepEqual(calls, ['gemini'], 'no wasted call to the paused provider');
	assert.ok((await q("select 1 from error_log where message like 'Falling back to gemini%'")).length >= 1);
	const usage = await q<any>('select provider, model from llm_usage order by id');
	assert.equal(usage.at(-1).provider, 'gemini');
});

test('Claude is used again once the pause is cleared', async () => {
	claudeDown = false;
	clearAiPause();
	assert.equal((await call()).data.ok, 'claude');
});

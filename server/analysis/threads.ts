/**
 * Conversations (people's email, not system reports): the AI writes a summary and rates sentiment, customer
 * state and red/amber/green with the reason, picks a topic, and lists action items and the numbers mentioned.
 * With the AI off (rules only) a simple keyword reading is used instead.
 */
import { q, one } from '../db';
import { getSettings } from '../settings';
import { aiJson, AiPaused } from '../ai/llm';
import { contextFor, topicKeys } from '../kb/kb';

export interface ThreadAnalysis {
	summary: string;
	party_type: string;
	external_party: string;
	topic: string;
	tags: string[];
	sentiment: 'positive' | 'neutral' | 'negative';
	customer_state: 'satisfied' | 'neutral' | 'at_risk' | 'dissatisfied';
	rag: 'red' | 'amber' | 'green';
	rag_reason: string;
	urgency: 'low' | 'medium' | 'high' | 'critical';
	awaiting: 'us' | 'them' | 'none';
	action_items: { description: string; owner: string; due_date: string; is_commitment: boolean }[];
	entities: { orders: string[]; probills: string[]; trucks: string[]; trailers: string[]; other_refs: string[] };
}

const schema = (topics: string[]) => ({
	type: 'object',
	properties: {
		summary: { type: 'string' },
		party_type: { type: 'string', enum: ['customer', 'broker', 'carrier', 'vendor', 'driver', 'internal', 'government', 'other'] },
		external_party: { type: 'string', description: 'company or person outside Wheel King, empty for internal' },
		topic: { type: 'string', enum: topics },
		tags: { type: 'array', items: { type: 'string' } },
		sentiment: { type: 'string', enum: ['positive', 'neutral', 'negative'] },
		customer_state: { type: 'string', enum: ['satisfied', 'neutral', 'at_risk', 'dissatisfied'] },
		rag: { type: 'string', enum: ['red', 'amber', 'green'] },
		rag_reason: { type: 'string' },
		urgency: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
		awaiting: { type: 'string', enum: ['us', 'them', 'none'] },
		action_items: { type: 'array', items: { type: 'object', properties: { description: { type: 'string' }, owner: { type: 'string' }, due_date: { type: 'string', description: 'YYYY-MM-DD or empty' }, is_commitment: { type: 'boolean' } }, required: ['description', 'owner', 'due_date', 'is_commitment'] } },
		entities: { type: 'object', properties: { orders: { type: 'array', items: { type: 'string' } }, probills: { type: 'array', items: { type: 'string' } }, trucks: { type: 'array', items: { type: 'string' } }, trailers: { type: 'array', items: { type: 'string' } }, other_refs: { type: 'array', items: { type: 'string' } } }, required: ['orders', 'probills', 'trucks', 'trailers', 'other_refs'] },
	},
	required: ['summary', 'party_type', 'external_party', 'topic', 'tags', 'sentiment', 'customer_state', 'rag', 'rag_reason', 'urgency', 'awaiting', 'action_items', 'entities'],
});

const NEG = /\b(late|delay|delayed|missed|complain|unacceptable|disappoint|frustrat|again|still waiting|no response|urgent|asap|escalat|damage|shortage|claim|refused|penalt|chargeback|cancel|lost)\b/i;
const RED = /\b(lawsuit|legal|attorney|claim|terminate|cancel(?:led)? (?:the )?contract|stop using|accident|theft|stolen|injur|chargeback|penalt)\b/i;

export function rulesAnalysis(msgs: { body_text: string; subject: string; from_addr: string }[], internal: string[]): ThreadAnalysis {
	const text = msgs.map((m) => `${m.subject}\n${m.body_text}`).join('\n').slice(0, 20000);
	const red = RED.test(text);
	const neg = NEG.test(text);
	const ext = msgs.find((m) => !internal.some((d) => m.from_addr.endsWith(`@${d}`)));
	return {
		summary: (msgs[msgs.length - 1]?.body_text || '').replace(/\s+/g, ' ').slice(0, 280),
		party_type: ext ? 'other' : 'internal',
		external_party: ext?.from_addr || '',
		topic: 'other',
		tags: [],
		sentiment: neg || red ? 'negative' : 'neutral',
		customer_state: red ? 'at_risk' : 'neutral',
		rag: red ? 'red' : neg ? 'amber' : 'green',
		rag_reason: red ? 'Contains words that signal a claim, legal, safety or churn risk (rules engine).' : neg ? 'Contains words that signal a delay or complaint (rules engine).' : 'No warning words found (rules engine).',
		urgency: red ? 'high' : neg ? 'medium' : 'low',
		awaiting: 'none',
		action_items: [],
		entities: { orders: [], probills: [], trucks: [], trailers: [], other_refs: [] },
	};
}

export async function analyseThread(threadId: number): Promise<'ai' | 'rules' | 'skipped'> {
	const s = await getSettings();
	const t = await one<any>('select * from threads where id=$1', [threadId]);
	if (!t) return 'skipped';
	const msgs = await q<any>('select sent_at, folder, from_addr, from_name, to_addrs, subject, body_text from messages where thread_id=$1 order by sent_at', [threadId]);
	if (!msgs.length) return 'skipped';
	const internal = s.general.internalDomains;
	let a: ThreadAnalysis;
	let model = 'rules';
	const useAi = s.ai.provider !== 'rules' && s.ai.analyseThreads;
	if (useAi) {
		const topics = await topicKeys();
		const recent = msgs.slice(-12);
		const prompt = [
			`Conversation from the mailbox, ${msgs.length} message(s)${msgs.length > recent.length ? ` (the last ${recent.length} shown)` : ''}. Internal domains: ${internal.join(', ')}.`,
			...recent.map((m: any, i: number) => {
				const dir = internal.some((d: string) => m.from_addr.endsWith(`@${d}`)) ? 'outbound/internal' : 'inbound';
				return `--- message ${i + 1} | ${dir} | ${new Date(m.sent_at).toISOString()} | from: ${m.from_name ? `${m.from_name} <${m.from_addr}>` : m.from_addr} | to: ${m.to_addrs.slice(0, 200)}\nSubject: ${m.subject}\n${stripQuoted(m.body_text).slice(0, 3000)}`;
			}),
			'---',
			'Record the analysis.',
		].join('\n');
		const system = `You are the email analyst of the Ravity AI Email Platform for ${s.general.orgName}.\n\n${await contextFor('threads')}`;
		const r = await aiJson<ThreadAnalysis>({ purpose: 'thread', system, prompt, schema: schema(topics), maxTokens: 2000 });
		a = r.data;
		model = r.model;
		if (!topics.includes(a.topic)) a.topic = 'other';
	} else {
		a = rulesAnalysis(msgs, internal);
	}
	await q(`update threads set needs_analysis=false, analysis=$2, summary=$3, sentiment=$4, rag=$5, rag_reason=$6, customer_state=$7, topic=$8, tags=$9,
		external_party=coalesce(nullif($10,''), external_party), model=$11, analysed_at=now() where id=$1`,
		[threadId, a, a.summary, a.sentiment, a.rag, a.rag_reason, a.customer_state, a.topic, (a.tags || []).slice(0, 5), a.external_party || '', model]);
	await q("delete from action_items where thread_id=$1 and status='open'", [threadId]);
	for (const ai of (a.action_items || []).slice(0, 15)) {
		await q('insert into action_items (thread_id, description, owner, due_date, is_commitment) values ($1,$2,$3,$4,$5)',
			[threadId, ai.description.slice(0, 400), ai.owner || null, /^\d{4}-\d\d-\d\d$/.test(ai.due_date) ? ai.due_date : null, !!ai.is_commitment]);
	}
	return model === 'rules' ? 'rules' : 'ai';
}

/** Drops quoted earlier messages ("On … wrote:", "From: … Sent: …") so each message is read once. */
export function stripQuoted(body: string) {
	const cut = body.search(/\n\s*(On .{5,120} wrote:|-{2,}\s*Original Message|From:\s.+\n\s*Sent:\s)/i);
	return (cut > 0 ? body.slice(0, cut) : body).trim();
}

/** Analyses waiting conversations, newest first, until the time budget runs out. */
export async function analysePending(budgetMs: number, limit = 200) {
	const start = Date.now();
	const ids = await q<{ id: number }>('select id from threads where needs_analysis order by last_at desc limit $1', [limit]);
	let done = 0;
	for (const { id } of ids) {
		if (Date.now() - start > budgetMs) break;
		try {
			await analyseThread(id);
			done++;
		} catch (e: any) {
			if (e instanceof AiPaused) { console.warn('[threads]', e.message); break; }
			console.error('[threads]', id, e.message);
			await q('update threads set needs_analysis=false, rag_reason=$2 where id=$1', [id, `Analysis failed: ${String(e.message).slice(0, 200)}`]);
		}
	}
	return done;
}

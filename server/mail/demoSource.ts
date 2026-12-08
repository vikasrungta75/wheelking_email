/**
 * Demo mail source (MAIL_SOURCE=demo): synthetic emails for today and yesterday, so the full pipeline can be
 * shown before Microsoft 365 is connected. Same emails every time for a given day; includes a CC'd duplicate
 * and a follow-up on a thread.
 */
import { TEMPLATES, rng } from '../synthetic';
import { getSettings } from '../settings';
import { currentWindow, startOfDay, now } from '../time';
import type { MailSource, SourceMessage } from './source';

function dayEmails(day: string, mailbox: string, tz: string): SourceMessage[] {
	const r = rng(Number(day.replace(/-/g, '')));
	const keys = Object.keys(TEMPLATES);
	const start = startOfDay(day, tz).getTime();
	const out: SourceMessage[] = [];
	for (let i = 0; i < 14; i++) {
		const k = keys[Math.floor(r() * keys.length)];
		const e = TEMPLATES[k](r);
		const at = new Date(start + (7 + i) * 3600_000 + Math.floor(r() * 3000_000));
		const id = `demo-${day}-${i}`;
		out.push({ graphId: `${id}-${mailbox}`, internetMessageId: `<${id}@demo.example>`, conversationId: `conv-${day}-${i}`, receivedAt: at, sentAt: at, from: e.from, fromName: '', to: [mailbox], cc: [], subject: e.subject, body: e.body, webLink: null, folder: 'inbox' });
		if (i === 2) { // a chaser on the same thread two hours later
			const later = new Date(at.getTime() + 2 * 3600_000);
			out.push({ graphId: `${id}-r-${mailbox}`, internetMessageId: `<${id}-r@demo.example>`, conversationId: `conv-${day}-${i}`, receivedAt: later, sentAt: later, from: e.from, fromName: '', to: [mailbox], cc: [], subject: `RE: ${e.subject}`, body: `Still waiting for an update on this. Please respond urgently.\n\nOn earlier, ${e.from} wrote:\n${e.body}`, webLink: null, folder: 'inbox' });
		}
	}
	return out;
}

export const demoSource: MailSource = {
	name: 'demo',
	async list(mailbox, _folders, since, until) {
		const s = await getSettings();
		const w = currentWindow(s.general.timezone, 2);
		// every demo mailbox sees the same emails (as if CC'd), so de-duplication is visible
		return w.days.flatMap((d) => dayEmails(d, mailbox, s.general.timezone)).filter((m) => m.receivedAt >= since && (!until || m.receivedAt < until) && m.receivedAt <= now());
	},
	async thread() { return []; },
};

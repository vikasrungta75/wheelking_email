/**
 * Small readers used when an email is stored: the alert level, threshold colour and money value in a report
 * subject, the error type in a report robot's error email, and what kind of mail-delivery event a non-report
 * email is (a bounce, an out-of-office reply, or a person's reply to a report).
 */

/** "Alert 2 - Truck Out of Yard without Trip …" → 2 */
export function alertLevel(subject: string): number | null {
	const m = (subject || '').replace(/^((re|fw|fwd)\s*:\s*)+/i, '').match(/^Alert\s*(\d)\b/i);
	return m ? Number(m[1]) : null;
}

/** "… Threshold: RED" → red */
export function thresholdOf(subject: string): string | null {
	const m = (subject || '').match(/threshold\s*:\s*(red|yellow|amber|green)/i);
	return m ? m[1].toLowerCase().replace('amber', 'yellow') : null;
}

/** Money or amount stated in the subject ("Order Value: 512,331.20", "Invoice Value: …", "Total Amount: …"). */
export function subjectValue(subject: string): number | null {
	const m = (subject || '').match(/(order value|invoice value|total amount|value)\s*[:=]\s*\$?\s*([\d,]+(?:\.\d+)?)/i);
	if (!m) return null;
	const v = Number(m[2].replace(/,/g, ''));
	return Number.isFinite(v) ? v : null;
}

export const ERROR_TYPES: Record<string, string> = {
	robot_stopped: 'Robot stopped',
	timeout: 'Timed out',
	connection: 'Database connection lost',
	sql: 'Database query error',
	deadlock: 'Database deadlock',
	code: 'Report code error',
	other: 'Other error',
};

/** For "… Error Email" and "Trip Event Update BOT Stopped" emails: the kind of failure and its message. */
export function errorInfo(subject: string, body: string): { type: string; text: string } | null {
	const s = subject || '';
	if (/bot stopped/i.test(s) && !/error email/i.test(s)) return { type: 'robot_stopped', text: s.trim().slice(0, 200) };
	if (!/error email/i.test(s)) return null;
	const m = (body || '').match(/Error Info:\s*([^\n]+)/i) || (body || '').match(/Error:\s*\n+\s*([^\n]+)/i);
	const text = (m ? m[1] : '').trim().slice(0, 300);
	return { type: classifyError(text), text };
}

export function classifyError(text: string): string {
	const t = text.toLowerCase();
	if (/deadlock/.test(t)) return 'deadlock';
	if (/timeout|timed out|etimedout/.test(t) && !/connect etimedout/.test(t)) return 'timeout';
	if (/connection|econnreset|etimedout|econnrefused|socket/.test(t)) return 'connection';
	if (/syntax|invalid column|invalid object|conversion failed|sql/.test(t)) return 'sql';
	if (/is not a function|is not defined|cannot read properties|is not iterable|undefined|null/.test(t)) return 'code';
	return 'other';
}

export type MailEventKind = 'bounce' | 'auto_reply' | 'reply';

/** What a non-report email says about delivery: a bounce (with the address that failed), an auto-reply, or a reply. */
export function mailEventOf(subject: string, body: string): { kind: MailEventKind; addresses: string[]; inner: string } | null {
	const s = (subject || '').trim();
	if (/^(undeliverable|delivery has failed|mail delivery failed|returned mail)\b/i.test(s)) {
		const found = new Set<string>();
		for (const m of (body || '').matchAll(/(?:message to|recipients?:?|delivered to)\s*<?([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})>?/gi)) found.add(m[1].toLowerCase());
		if (!found.size) for (const m of (body || '').matchAll(/\b([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})\b.{0,40}(?:wasn'?t found|couldn'?t be delivered|does not exist)/gi)) found.add(m[1].toLowerCase());
		return { kind: 'bounce', addresses: [...found].filter((a) => !/^reports@/i.test(a)).slice(0, 10), inner: s.replace(/^[^:]*:\s*/, '') };
	}
	if (/^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office)\b/i.test(s)) return { kind: 'auto_reply', addresses: [], inner: s.replace(/^[^:]*:\s*/, '') };
	if (/^((re|fw|fwd)\s*:\s*)+/i.test(s)) return { kind: 'reply', addresses: [], inner: s.replace(/^((re|fw|fwd)\s*:\s*)+/i, '') };
	return null;
}

/** Subjects that are never a report themselves, even when the quoted report text sits at the bottom of the body. */
export const NOT_A_REPORT = /^\s*((re|fw|fwd)\s*:|automatic reply|undeliverable|delivery has failed|out of office)/i;

/** Text helpers: HTML to text, tables from HTML or from the tab-separated text Outlook exports, redaction. */

const ENT: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };
export function decodeEntities(s: string) {
	return s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
		const k = e.toLowerCase();
		if (k in ENT) return ENT[k];
		if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
		if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10));
		return m;
	});
}

/** HTML to plain text that keeps table rows as tab-separated lines (the same shape as the Outlook export). */
export function htmlToText(html: string): string {
	let s = html
		.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(p|div|h\d|li)>/gi, '\n')
		.replace(/<tr[^>]*>/gi, '\n')
		.replace(/<t[dh][^>]*>/gi, '\t')
		.replace(/<[^>]+>/g, '');
	s = decodeEntities(s);
	return s.replace(/[  ]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

export interface Table { header: string[]; rows: string[][] }

/** The largest table in an HTML body; the first row (or the <th> row) is the header. */
export function tableFromHtml(html: string): Table | null {
	const tables = html.match(/<table[\s\S]*?<\/table>/gi) || [];
	let best: Table | null = null;
	for (const t of tables) {
		const trs = t.match(/<tr[\s\S]*?<\/tr>/gi) || [];
		const rows = trs.map((tr) => (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || []).map((c) => decodeEntities(c.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()));
		const nonEmpty = rows.filter((r) => r.some((c) => c));
		if (nonEmpty.length < 1) continue;
		const cand = { header: nonEmpty[0], rows: nonEmpty.slice(1) };
		if (!best || cand.rows.length > best.rows.length) best = cand;
	}
	return best;
}

/**
 * Tables in the plain-text body: each data row is a line that starts with a tab, cells separated by tabs.
 * The header line just before the rows has its cell names run together ("CustomerOrder NoProbill No…"),
 * so it is returned as `rawHeader`; the column names come from the report catalogue.
 */
export function tableFromText(text: string): { rawHeader: string; rows: string[][] } {
	const rows: string[][] = [];
	let rawHeader = '';
	let last = '';
	for (const line of text.split(/\r?\n/)) {
		if (/^\s*NOTE:/i.test(line)) break;
		if (line.startsWith('\t')) {
			if (!rows.length) rawHeader = last.trim();
			rows.push(line.split('\t').slice(1).map((c) => c.trim()));
		} else if (line.trim()) last = line;
	}
	return { rawHeader, rows };
}

/** Best guess at the names in a run-together header ("CustomerOrder NoProbill No" → Customer, Order No, Probill No). */
export function splitHeader(raw: string): string[] {
	return raw
		.replace(/([a-z\)\.%])([A-Z#])/g, '$1|$2')
		.replace(/(ETA|POD|MIR|BVD|OOS|ID|No|#)(?=[A-Z][a-z])/g, '$1|')
		.split('|')
		.map((s) => s.trim())
		.filter(Boolean);
}

/** Schedule 3: card, bank, identity and password details are removed before any text goes to the AI. */
export function redact(text: string): string {
	return text
		.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => (luhn(m.replace(/\D/g, '')) ? '[card removed]' : m))
		.replace(/\b(password|passcode|pwd|pin)\s*[:=]\s*\S+/gi, '$1: [removed]')
		.replace(/\b(account|acct|a\/c|iban|routing|transit|swift|sin|ssn)(\s*(no\.?|number|#))?\s*[:#]?\s*[A-Z0-9][A-Z0-9 -]{5,30}\d/gi, '$1 [removed]')
		.replace(/\b\d{3}[- ]\d{3}[- ]\d{3}\b/g, '[id removed]')
		.replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[id removed]');
}
function luhn(d: string) {
	if (d.length < 13) return false;
	let sum = 0;
	for (let i = 0; i < d.length; i++) {
		let n = +d[d.length - 1 - i];
		if (i % 2) { n *= 2; if (n > 9) n -= 9; }
		sum += n;
	}
	return sum % 10 === 0;
}

export const normAddr = (a: string) => (a || '').trim().toLowerCase().replace(/^.*<([^>]+)>.*$/, '$1');

/** Subject without RE:/FW: prefixes, lower-cased and squashed: used to group threads. */
export function threadSubject(s: string) {
	return (s || '').replace(/^((re|fw|fwd|tr|aw)\s*(\[\d+\])?\s*:\s*)+/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

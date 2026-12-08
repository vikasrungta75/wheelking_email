/** HTML to text, comparison-friendly normalisation, and redaction for anything sent to the AI. */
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

export function htmlToText(html: string): string {
	let s = html
		.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(p|div|h\d|li|tr)>/gi, '\n')
		.replace(/<t[dh][^>]*>/gi, '\t')
		.replace(/<[^>]+>/g, '');
	s = decodeEntities(s);
	return s.replace(/[  ]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

/** Lower case, straight quotes, single spaces: for checking a quote really appears in an email. */
export function normForMatch(s: string): string {
	return (s || '')
		.toLowerCase()
		.replace(/[‘’‛`]/g, "'")
		.replace(/[“”]/g, '"')
		.replace(/[–—]/g, '-')
		.replace(/…/g, '...')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Drops quoted earlier messages so the new text of a reply is read on its own. */
export function newPartOfReply(body: string): string {
	const cut = body.search(/\n\s*(On .{5,160} wrote:|-{2,}\s*Original Message|From:\s.+\n\s*(Sent|Date):\s)/i);
	return (cut > 0 ? body.slice(0, cut) : body).trim();
}

/** Card, bank, ID and password details removed before any text goes to the AI. */
export function redact(text: string): string {
	return text
		.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => (luhn(m.replace(/\D/g, '')) ? '[card removed]' : m))
		.replace(/\b(password|passcode|pwd|otp|pin)\s*[:=]\s*\S+/gi, '$1: [removed]')
		.replace(/\b(account|acct|a\/c)\s*(no\.?|number|#)?\s*[:#]?\s*\d[\d -]{7,20}\d/gi, '$1 [removed]')
		.replace(/\bIFSC\s*[:#]?\s*[A-Z]{4}0[A-Z0-9]{6}\b/gi, 'IFSC [removed]')
		.replace(/\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/g, '[id removed]') // Aadhaar
		.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN removed]');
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

/** For few-shot and golden examples made from corrections: masks addresses, phone numbers and long numbers. */
export function anonymise(text: string): string {
	return text
		.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'person@example.com')
		.replace(/(\+?91[\s-]?)?\b[6-9]\d{9}\b/g, '9XXXXXXXXX')
		.replace(/\b\d{6,}\b/g, (m) => 'X'.repeat(m.length));
}

export const words = (s: string) => normForMatch(s).split(' ').filter(Boolean);

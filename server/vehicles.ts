/**
 * Indian vehicle registration numbers: "MH 12 AB 1234", "mh-12-ab-1234" → "MH12AB1234"; Bharat series
 * "22 BH 1234 AA" → "22BH1234AA". The patterns that count as a registration are configurable (Settings → Analysis).
 */
export function normaliseVehicle(raw: string): string {
	return (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isRegistration(norm: string, patterns: string[]): boolean {
	return patterns.some((p) => {
		try { return new RegExp(p).test(norm); } catch { return false; }
	});
}

/** Registration-like tokens in free text (used by the offline extractor and the evidence checks). */
export function findVehicles(text: string, patterns: string[]): string[] {
	const out = new Set<string>();
	const re = /\b(\d{2}\s*[- ]?\s*BH\s*[- ]?\s*\d{4}\s*[- ]?\s*[A-Z]{1,2}|[A-Z]{2}\s*[- ]?\s*\d{1,2}\s*[- ]?\s*[A-Z]{0,3}\s*[- ]?\s*\d{4})\b/gi;
	for (const m of text.matchAll(re)) {
		const n = normaliseVehicle(m[1]);
		if (isRegistration(n, patterns)) out.add(n);
	}
	return [...out];
}

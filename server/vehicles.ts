/**
 * North American fleet identifiers. Emails and reports name equipment by fleet number, not by plate:
 *   "Truck 4512", "Unit #4512", "tractor 4512", "PU 4512"  → TRK-4512
 *   "Trailer 53012", "TRL# 53012", "reefer 7781"           → TRL-53012
 *   a 17-character VIN                                      → the VIN
 * Anything else (a plate typed into the masters, say) is kept as upper-case letters and digits.
 * Which normalised forms count as equipment is configurable (Settings → Vehicles).
 */
const TRUCK = '(?:trucks?|trk|units?|tractors?|power\\s*units?|pu)';
const TRAILER = '(?:trailers?|trl|trlr|reefers?|dry\\s*vans?)';
const NUM = '(?:\\s*(?:#|no\\.?|number|num\\.?)?\\s*[:#]?\\s*)([A-Z]{0,4}-?\\d[A-Z0-9-]{0,9})';
const VIN = /\b([A-HJ-NPR-Z0-9]{17})\b/gi;

const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function normaliseVehicle(raw: string): string {
	const s = (raw || '').trim();
	if (!s) return '';
	const canon = s.toUpperCase().match(/^(TRK|TRL)-?([A-Z0-9]+)$/);
	if (canon) return `${canon[1]}-${canon[2]}`;
	const t = s.match(new RegExp(`^${TRUCK}${NUM}$`, 'i'));
	if (t) return `TRK-${clean(t[1])}`;
	const r = s.match(new RegExp(`^${TRAILER}${NUM}$`, 'i'));
	if (r) return `TRL-${clean(r[1])}`;
	return clean(s);
}

export function isRegistration(norm: string, patterns: string[]): boolean {
	return patterns.some((p) => {
		try { return new RegExp(p).test(norm); } catch { return false; }
	});
}

/** Equipment named in free text, normalised (used by the offline extractor, grounding and entity look-up). */
export function findVehicles(text: string, patterns: string[] = DEFAULT_VEHICLE_PATTERNS): string[] {
	const out = new Set<string>();
	for (const [kind, word] of [['TRK', TRUCK], ['TRL', TRAILER]] as const) {
		for (const m of (text || '').matchAll(new RegExp(`\\b${word}${NUM}\\b`, 'gi'))) out.add(`${kind}-${clean(m[1])}`);
	}
	for (const m of (text || '').matchAll(VIN)) if (/\d/.test(m[1]) && /[A-Z]/i.test(m[1])) out.add(m[1].toUpperCase());
	return [...out].filter((v) => isRegistration(v, patterns));
}

/** True when the normalised identifier is written in the text, with or without its truck / trailer word. */
export function vehicleInText(norm: string, text: string): boolean {
	if (findVehicles(text, ['.*']).includes(norm)) return true;
	const id = norm.replace(/^(TRK|TRL)-/, '');
	return id.length >= 3 && new RegExp(`(^|[^A-Z0-9])${id.split('').join('[- ]?')}([^A-Z0-9]|$)`, 'i').test(text);
}

export const DEFAULT_VEHICLE_PATTERNS = ['^TRK-[A-Z0-9]{2,10}$', '^TRL-[A-Z0-9]{2,10}$', '^[A-HJ-NPR-Z0-9]{17}$'];

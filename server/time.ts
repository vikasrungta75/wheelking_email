/**
 * Day logic. "D" is today in the organisation's time zone (default America/Toronto, Ontario), "D-1" the day before.
 * All calendar arithmetic is on YYYY-MM-DD strings, so it is safe across DST changes in other zones.
 * The clock can be set in tests (setNow).
 */
let fixedNow: Date | null = null;
export const setNow = (d: Date | null) => { fixedNow = d; };
export const now = () => (fixedNow ? new Date(fixedNow) : new Date());

/** The calendar day of a moment in a time zone: "2026-12-08". */
export function dayIn(d: Date, tz: string): string {
	return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function addDays(day: string, n: number): string {
	const t = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + n * 86400_000;
	return new Date(t).toISOString().slice(0, 10);
}

/** UTC instant when a calendar day starts in a time zone (handles any offset, including DST days). */
export function startOfDay(day: string, tz: string): Date {
	const guess = Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
	const offset = (t: number) => {
		const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
		const g = (k: string) => +(p.find((x) => x.type === k)?.value || 0);
		return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - t;
	};
	let t = guess - offset(guess);
	t = guess - offset(t); // second pass settles the offset in force at that instant
	return new Date(t);
}

export interface Window { today: string; firstDay: string; days: string[]; startUtc: Date }

/** The current analysis window: D (windowDays = 1) or D-1 and D (windowDays = 2). Never more than 2 days. */
export function currentWindow(tz: string, windowDays: number, at: Date = now()): Window {
	const n = Math.max(1, Math.min(2, Math.round(windowDays || 2)));
	const today = dayIn(at, tz);
	const firstDay = addDays(today, -(n - 1));
	const days = n === 2 ? [firstDay, today] : [today];
	return { today, firstDay, days, startUtc: startOfDay(firstDay, tz) };
}

export const inWindow = (emailDay: string, w: Window) => emailDay >= w.firstDay && emailDay <= w.today;

/** "3h", "2d" */
export function age(from: Date | string, at: Date = now()): string {
	const m = Math.max(0, (at.getTime() - new Date(from).getTime()) / 60000);
	if (m < 60) return `${Math.round(m)}m`;
	if (m < 48 * 60) return `${Math.floor(m / 60)}h`;
	return `${Math.floor(m / 1440)}d`;
}

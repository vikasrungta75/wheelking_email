import React from 'react';
import {
	Clock, Wrench, ShieldAlert, Receipt, FileText, UserX, MessageSquareWarning, Handshake, Scale, CircleDot,
	Route, Headset, Landmark, ShieldCheck, Inbox, LayoutGrid, Building2, type LucideIcon,
} from 'lucide-react';

/** One icon per category and per department, so a row can be read at a glance. Unknown names fall back by keyword. */
const CATEGORY: [RegExp, LucideIcon][] = [
	[/delay|late|pickup/i, Clock],
	[/breakdown|vehicle issue|maintenance|tire/i, Wrench],
	[/accident|damage|theft/i, ShieldAlert],
	[/billing|payment|invoice/i, Receipt],
	[/document|pod|bol/i, FileText],
	[/driver/i, UserX],
	[/complaint|escalation/i, MessageSquareWarning],
	[/vendor|carrier|market/i, Handshake],
	[/compliance|legal|regulat|rto/i, Scale],
];
const DEPARTMENT: [RegExp, LucideIcon][] = [
	[/^unassigned$/i, Inbox],
	[/operation|dispatch/i, Route],
	[/customer/i, Headset],
	[/finance|billing|account/i, Landmark],
	[/fleet|maintenance/i, Wrench],
	[/safety|compliance/i, ShieldCheck],
	[/vendor|carrier|procure/i, Handshake],
];

const pick = (list: [RegExp, LucideIcon][], name: string | null | undefined, fallback: LucideIcon) => list.find(([re]) => re.test(name || ''))?.[1] || fallback;

export const categoryIcon = (name?: string | null) => pick(CATEGORY, name, CircleDot);
export const departmentIcon = (name?: string | null) => (name === 'All' ? LayoutGrid : pick(DEPARTMENT, name, Building2));

export function CategoryIcon({ name, size = 16 }: { name?: string | null; size?: number }) {
	const I = categoryIcon(name);
	return <I size={size} strokeWidth={2} aria-hidden />;
}
export function DepartmentIcon({ name, size = 16 }: { name?: string | null; size?: number }) {
	const I = departmentIcon(name);
	return <I size={size} strokeWidth={2} aria-hidden />;
}

/** Initials in a small circle, for owners. */
export function Avatar({ name, size = 24 }: { name?: string | null; size?: number }) {
	if (!name) return null;
	const initials = name.replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
	return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42 }} title={name}>{initials}</span>;
}

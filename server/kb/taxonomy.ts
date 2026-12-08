/** Departments and categories, cached for the pipeline (cleared when an admin edits them). */
import { q } from '../db';

export interface Dept { id: number; name: string; head_user_id: number | null; alert_emails: string[]; teams_webhook_enc: string }
export interface Category { id: number; name: string; parent_id: number | null; default_department_id: number | null; description: string }

let cache: { at: number; depts: Dept[]; cats: Category[] } | null = null;
export const resetTaxonomy = () => { cache = null; };

async function load() {
	if (cache && Date.now() - cache.at < 30_000) return cache;
	const depts = await q<Dept>('select id, name, head_user_id, alert_emails, teams_webhook_enc from departments where active order by sort, name');
	const cats = await q<Category>('select id, name, parent_id, default_department_id, description from categories where active order by sort, name');
	cache = { at: Date.now(), depts, cats };
	return cache;
}
export const departments = async () => (await load()).depts;
export const categories = async () => (await load()).cats;
export const topCategories = async () => (await load()).cats.filter((c) => !c.parent_id);
export async function categoryByName(name: string | null | undefined, parentId: number | null = null) {
	if (!name) return null;
	const n = name.trim().toLowerCase();
	return (await load()).cats.find((c) => c.name.toLowerCase() === n && (parentId === null ? !c.parent_id : c.parent_id === parentId)) || null;
}
export async function deptByName(name: string | null | undefined) {
	if (!name) return null;
	return (await load()).depts.find((d) => d.name.toLowerCase() === name.trim().toLowerCase()) || null;
}
export const UNASSIGNED = 'Unassigned';

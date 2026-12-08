/**
 * Row-level access. Admin and Management see every department and Unassigned; Department heads and Viewers see
 * only their departments (never Unassigned). Every issue, working-signal, matrix and export query goes through
 * scope(), so the rule is applied in one place.
 */
import type { User } from './auth';

export const ALL_DEPTS = (u: User) => u.role === 'admin' || u.role === 'management';
export const canAct = (u: User) => u.role !== 'viewer';
export const isAdmin = (u: User) => u.role === 'admin';

/** SQL condition on a department_id column, with its parameter appended to params. */
export function scope(u: User, column: string, params: unknown[]): string {
	if (ALL_DEPTS(u)) return 'true';
	params.push(u.departments);
	return `${column} = any($${params.length}::int[])`;
}

export function canSeeDepartment(u: User, departmentId: number | null): boolean {
	if (ALL_DEPTS(u)) return true;
	return departmentId != null && u.departments.includes(departmentId);
}

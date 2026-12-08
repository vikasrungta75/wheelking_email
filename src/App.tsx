import React from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import Login from './pages/Login';
import Current from './pages/Current';
import Historical from './pages/Historical';
import Matrix from './pages/Matrix';
import Operations from './pages/admin/Operations';
import Quality from './pages/admin/Quality';
import Knowledge from './pages/admin/Knowledge';
import Prompts from './pages/admin/Prompts';
import Settings from './pages/admin/Settings';
import Logs from './pages/admin/Logs';
import Users from './pages/admin/Users';

export interface Me { user: { id: number; email: string; name: string; role: 'admin' | 'management' | 'dept_head' | 'viewer'; departments: number[] }; org: string }
export const MeContext = React.createContext<Me | null>(null);
export const useMe = () => React.useContext(MeContext)!;
export const ROLE_LABEL: Record<string, string> = { admin: 'Admin', management: 'Management', dept_head: 'Department head', viewer: 'Viewer' };

export default function App() {
	const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/auth/me'), retry: false });
	const qc = useQueryClient();
	if (me.isLoading) return <div className="loading">Loading…</div>;
	if (!me.data) return <Routes><Route path="*" element={<Login />} /></Routes>;
	const admin = me.data.user.role === 'admin';
	const logout = async () => { await api('/api/auth/logout', { method: 'POST', body: {} }); qc.clear(); window.location.href = '/login'; };
	return (
		<MeContext.Provider value={me.data}>
			<div className="shell">
				<aside className="side">
					<div className="brand"><img src="/ravity-logo.svg" alt="Ravity" /><b>Email issue intelligence</b><small>{me.data.org}</small></div>
					<nav>
						<NavLink to="/" end>Current issues</NavLink>
						<NavLink to="/historical">Historical issues</NavLink>
						<NavLink to="/matrix">Performance matrix</NavLink>
						{admin && <>
							<div className="group">Admin</div>
							<NavLink to="/admin/operations">Operations</NavLink>
							<NavLink to="/admin/quality">Quality and corrections</NavLink>
							<NavLink to="/admin/knowledge">Knowledge base</NavLink>
							<NavLink to="/admin/prompts">Prompts</NavLink>
							<NavLink to="/admin/settings">Settings</NavLink>
							<NavLink to="/admin/users">Users</NavLink>
							<NavLink to="/admin/logs">Logs</NavLink>
						</>}
					</nav>
					<div className="side-foot">
						{me.data.user.name || me.data.user.email}<small>{ROLE_LABEL[me.data.user.role]}</small>
						<button onClick={logout}>Sign out</button>
						<small style={{ marginTop: 8 }}>Read-only access to mailboxes</small>
					</div>
				</aside>
				<main className="main">
					<Routes>
						<Route path="/" element={<Current />} />
						<Route path="/historical" element={<Historical />} />
						<Route path="/matrix" element={<Matrix />} />
						{admin && <>
							<Route path="/admin/operations" element={<Operations />} />
							<Route path="/admin/quality" element={<Quality />} />
							<Route path="/admin/knowledge" element={<Knowledge />} />
							<Route path="/admin/prompts" element={<Prompts />} />
							<Route path="/admin/settings" element={<Settings />} />
							<Route path="/admin/users" element={<Users />} />
							<Route path="/admin/logs" element={<Logs />} />
						</>}
						<Route path="*" element={<Navigate to="/" />} />
					</Routes>
				</main>
				<img className="ravity-mark" src="/ravity-logo.svg" alt="" />
			</div>
		</MeContext.Provider>
	);
}

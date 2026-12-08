import React from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, History, Grid3x3, Activity, Sparkles, Settings as SettingsIcon, Users as UsersIcon, ScrollText, LogOut, Lock } from 'lucide-react';
import { api } from './api';
import Login from './pages/Login';
import Current from './pages/Current';
import Historical from './pages/Historical';
import Matrix from './pages/Matrix';
import Operations from './pages/admin/Operations';
import AiQuality from './pages/admin/AiQuality';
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
					<div className="brand"><img src="/ravity-logo.svg" alt="Ravity" /><b>RLogistics</b><span className="brand-sub">Email Intelligence</span><small>{me.data.org}</small></div>
					<nav>
						<NavLink to="/" end><AlertCircle size={17} /><span>Current issues</span></NavLink>
						<NavLink to="/historical"><History size={17} /><span>Historical issues</span></NavLink>
						<NavLink to="/matrix"><Grid3x3 size={17} /><span>Performance matrix</span></NavLink>
						{admin && <>
							<div className="group">Admin</div>
							<NavLink to="/admin/operations"><Activity size={17} /><span>Status</span></NavLink>
							<NavLink to="/admin/ai"><Sparkles size={17} /><span>Model &amp; quality</span></NavLink>
							<NavLink to="/admin/settings"><SettingsIcon size={17} /><span>Settings</span></NavLink>
							<NavLink to="/admin/users"><UsersIcon size={17} /><span>Users</span></NavLink>
							<NavLink to="/admin/logs"><ScrollText size={17} /><span>Logs</span></NavLink>
						</>}
					</nav>
					<div className="side-foot">
						{me.data.user.name || me.data.user.email}<small>{ROLE_LABEL[me.data.user.role]}</small>
						<button onClick={logout}><LogOut size={14} /> Sign out</button>
						<small style={{ marginTop: 8 }}><Lock size={11} /> Read-only access to mailboxes</small>
					</div>
				</aside>
				<main className="main">
					<Routes>
						<Route path="/" element={<Current />} />
						<Route path="/historical" element={<Historical />} />
						<Route path="/matrix" element={<Matrix />} />
						{admin && <>
							<Route path="/admin/operations" element={<Operations />} />
							<Route path="/admin/ai" element={<AiQuality />} />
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

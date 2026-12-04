import React from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import { RangeProvider } from './components/ui';
import Login from './pages/Login';
import Overview from './pages/Overview';
import Reports from './pages/Reports';
import ReportDetail from './pages/ReportDetail';
import Issues from './pages/Issues';
import Conversations from './pages/Conversations';
import ConversationDetail from './pages/ConversationDetail';
import Alerts from './pages/Alerts';
import Briefing from './pages/Briefing';
import Knowledge from './pages/Knowledge';
import Rules from './pages/Rules';
import Settings from './pages/Settings';
import Message from './pages/Message';
import Health from './pages/Health';
import Accountability from './pages/Accountability';
import Business from './pages/Business';
import People from './pages/People';

export interface Me { user: { id: number; email: string; name: string; role: 'admin' | 'viewer' }; org: string }
export const MeContext = React.createContext<Me | null>(null);
export const useMe = () => React.useContext(MeContext)!;

const NAV = [
	{ to: '/', label: 'Overview', end: true },
	{ to: '/briefing', label: 'Daily briefing' },
	{ to: '/issues', label: 'Repeat issues' },
	{ to: '/business', label: 'Business health' },
	{ to: '/accountability', label: 'Accountability' },
	{ to: '/health', label: 'System health' },
	{ to: '/reports', label: 'Reports' },
	{ to: '/conversations', label: 'Conversations' },
	{ to: '/alerts', label: 'Alerts' },
	{ to: '/rules', label: 'Rules' },
	{ to: '/knowledge', label: 'Knowledge & Skills' },
	{ to: '/people', label: 'People' },
	{ to: '/settings', label: 'Settings' },
];

export default function App() {
	const me = useQuery({ queryKey: ['me'], queryFn: () => api<Me>('/api/auth/me'), retry: false });
	const alerts = useQuery({ queryKey: ['alert-count'], queryFn: () => api('/api/alerts?status=open'), enabled: !!me.data, refetchInterval: 120_000 });
	const qc = useQueryClient();
	const nav = useNavigate();
	if (me.isLoading) return <div className="loading">Loading…</div>;
	if (!me.data) return <Routes><Route path="*" element={<Login />} /></Routes>;
	const open = (alerts.data?.counts || []).reduce((s: number, c: any) => s + c.open, 0);
	const logout = async () => { await api('/api/auth/logout', { method: 'POST' }); qc.clear(); nav('/login'); window.location.reload(); };
	return (
		<MeContext.Provider value={me.data}>
			<RangeProvider>
				<div className="shell">
					<aside className="side">
						<div className="brand"><img src="/ravity-logo.svg" alt="Ravity" /><b>Mail Intelligence</b><small>{me.data.org}</small></div>
						<nav>{NAV.map((x) => <NavLink key={x.to} to={x.to} end={x.end}>{x.label}{x.to === '/alerts' && open ? <span className="badge">{open}</span> : null}</NavLink>)}</nav>
						<div className="side-foot">
							<div>{me.data.user.name || me.data.user.email}<small>{me.data.user.role}</small></div>
							<button className="link" onClick={logout}>Sign out</button>
							<small className="muted">Read-only · Ravity AI Email Platform</small>
						</div>
					</aside>
					<main className="main">
						<Routes>
							<Route path="/" element={<Overview />} />
							<Route path="/briefing" element={<Briefing />} />
							<Route path="/issues" element={<Issues />} />
							<Route path="/reports" element={<Reports />} />
							<Route path="/reports/:key" element={<ReportDetail />} />
							<Route path="/conversations" element={<Conversations />} />
							<Route path="/conversations/:id" element={<ConversationDetail />} />
							<Route path="/messages/:id" element={<Message />} />
							<Route path="/alerts" element={<Alerts />} />
							<Route path="/health" element={<Health />} />
							<Route path="/accountability" element={<Accountability />} />
							<Route path="/business" element={<Business />} />
							<Route path="/people" element={<People />} />
							<Route path="/rules" element={<Rules />} />
							<Route path="/knowledge" element={<Knowledge />} />
							<Route path="/settings" element={<Settings />} />
							<Route path="/login" element={<Navigate to="/" />} />
							<Route path="*" element={<Navigate to="/" />} />
						</Routes>
					</main>
				</div>
			</RangeProvider>
		</MeContext.Provider>
	);
}

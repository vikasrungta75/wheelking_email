import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';

export default function Login() {
	const opts = useQuery({ queryKey: ['auth-options'], queryFn: () => api('/api/auth/options') });
	const [email, setEmail] = useState('');
	const [password, setPassword] = useState('');
	const [error, setError] = useState(new URLSearchParams(window.location.search).get('error') || '');
	const [busy, setBusy] = useState(false);
	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true); setError('');
		try { await api('/api/auth/login', { body: { email, password } }); window.location.href = '/'; } catch (err: any) { setError(err.message); }
		setBusy(false);
	};
	return (
		<div className="login">
			<div className="left">
				<img src="/ravity-logo.svg" alt="Ravity" style={{ height: 26, filter: 'brightness(0) invert(1)', alignSelf: 'flex-start' }} />
				<div className="brand-mark">RLogistics <span>Email Intelligence</span></div>
				<h1><span className="kw">Issues</span> that need action, from your email</h1>
				<p>Every email from today and yesterday is checked for problems that need someone to act, rated for how critical they are, and routed to the right department. Mailboxes are only read, never changed.</p>
			</div>
			<div className="right">
				<form onSubmit={submit}>
					<h2>Sign in to {opts.data?.org || 'Wheel King TransHaul'}</h2>
					{opts.data?.sso && <a className="btn primary" style={{ textAlign: 'center', padding: 10 }} href="/api/auth/sso/start">Sign in with Microsoft</a>}
					{opts.data?.local !== false && <>
						{opts.data?.sso && <div className="muted small" style={{ textAlign: 'center', margin: '6px 0' }}>or with a local account</div>}
						<label className="f">Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
						<label className="f">Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
						<button className="btn pink" style={{ padding: 10, marginTop: 8 }} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
					</>}
					{error && <div className="error">{error}</div>}
				</form>
			</div>
		</div>
	);
}

import React, { useState } from 'react';
import { api } from '../api';

export default function Login() {
	const [email, setEmail] = useState('');
	const [password, setPassword] = useState('');
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const submit = async (e: React.FormEvent) => {
		e.preventDefault();
		setBusy(true);
		setError('');
		try {
			await api('/api/auth/login', { body: { email, password } });
			window.location.href = '/';
		} catch (err: any) { setError(err.message); }
		setBusy(false);
	};
	return (
		<div className="login">
			<form onSubmit={submit} className="card">
				<img src="/ravity-logo.svg" alt="Ravity" height={34} />
				<h2>Wheel King Mail Intelligence</h2>
				<p className="muted">Read-only analysis of the Wheel King TransHaul mailboxes</p>
				<label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus required /></label>
				<label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
				{error && <div className="error">{error}</div>}
				<button className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
			</form>
		</div>
	);
}

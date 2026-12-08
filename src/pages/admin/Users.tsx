import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { Card, Title, Loading, ErrorBox } from '../../components/ui';
import { ago } from '../../lib/format';
import { ROLE_LABEL } from '../../App';
import { useLookups } from '../../components/issues';

const blank = { id: 0, email: '', name: '', role: 'viewer', departments: [] as number[], password: '', active: true };
export default function Users() {
	const qc = useQueryClient();
	const users = useQuery({ queryKey: ['users'], queryFn: () => api('/api/admin/users') });
	const L = useLookups().data;
	const [f, setF] = useState<any>(null);
	const save = useMutation({ mutationFn: () => api('/api/admin/users', { body: { ...f, id: f.id || undefined, password: f.password || undefined } }), onSuccess: () => { setF(null); qc.invalidateQueries({ queryKey: ['users'] }); } });
	const depts = L?.allDepartments || [];
	return (
		<div className="page">
			<div className="page-h"><Title eyebrow="Admin" kw="Users" rest="and access" sub="Admin: everything. Management: all departments. Department head: own departments, can act. Viewer: read-only, chosen departments. Users sign in with Microsoft (preferred) or a local password." />
				<button className="btn pink" onClick={() => setF({ ...blank })}>Add user</button></div>
			{f && (
				<Card title={f.id ? `Edit ${f.email}` : 'New user'} tone="blue">
					<div className="grid3">
						<label className="f">Email<input value={f.email} disabled={!!f.id} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
						<label className="f">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
						<label className="f">Role<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
					</div>
					{['dept_head', 'viewer'].includes(f.role) && <div className="row"><span className="muted small">Departments:</span>{depts.map((x: any) => <label key={x.id} className="inline"><input type="checkbox" checked={f.departments.includes(x.id)} onChange={(e) => setF({ ...f, departments: e.target.checked ? [...f.departments, x.id] : f.departments.filter((y: number) => y !== x.id) })} /> {x.name}</label>)}</div>}
					<div className="grid3"><label className="f">Local password (optional; 12+ characters){f.id ? ' — leave empty to keep' : ''}<input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
						<label className="f">Active<select value={f.active ? '1' : '0'} onChange={(e) => setF({ ...f, active: e.target.value === '1' })}><option value="1">Active</option><option value="0">Disabled</option></select></label></div>
					<div className="row"><button className="btn primary" onClick={() => save.mutate()}>Save</button><button className="btn" onClick={() => setF(null)}>Cancel</button></div>
					<ErrorBox error={save.error} />
				</Card>
			)}
			<Card tone="navy">
				{users.isLoading ? <Loading /> : <table className="tbl"><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Departments</th><th>Sign-in</th><th>Last sign-in</th><th /></tr></thead>
					<tbody>{users.data.map((u: any) => (
						<tr key={u.id} className={u.active ? '' : 'dim'}><td>{u.email}</td><td>{u.name}</td><td>{ROLE_LABEL[u.role]}</td>
							<td className="small">{['admin', 'management'].includes(u.role) ? 'All' : u.departments.map((id: number) => depts.find((x: any) => x.id === id)?.name).filter(Boolean).join(', ')}</td>
							<td className="small">{[u.sso_linked && 'Microsoft', u.has_password && 'password'].filter(Boolean).join(', ') || 'Microsoft (not yet)'}</td><td>{ago(u.last_login_at)}</td>
							<td><button className="btn small" onClick={() => setF({ ...u, password: '' })}>Edit</button></td></tr>))}</tbody></table>}
			</Card>
		</div>
	);
}

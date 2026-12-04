import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from '../api';
import { Card, useRange, Loading, ErrorBox } from '../components/ui';
import { n, d } from '../lib/format';
import { useMe } from '../App';

const EMPTY = { name: '', email: '', aliases: '', role: '', team: '', division: '', manager: '', deputy: '', active: true, left_on: '', notes: '' };

/** The staff directory: who is behind the names and addresses in the reports (role, team, manager, deputy, leavers). */
export default function People() {
	const { from, to } = useRange();
	const isAdmin = useMe().user.role === 'admin';
	const qc = useQueryClient();
	const q = useQuery({ queryKey: ['people', from, to], queryFn: () => api(`/api/people${qs({ from, to })}`) });
	const [edit, setEdit] = useState<any>(null);
	const [paste, setPaste] = useState('');
	const [find, setFind] = useState('');
	const done = () => { setEdit(null); qc.invalidateQueries({ queryKey: ['people'] }); qc.invalidateQueries({ queryKey: ['scorecard'] }); };
	const save = useMutation({ mutationFn: (p: any) => api(p.id ? `/api/people/${p.id}` : '/api/people', { method: p.id ? 'PATCH' : 'POST', body: p }), onSuccess: done });
	const del = useMutation({ mutationFn: (id: number) => api(`/api/people/${id}`, { method: 'DELETE' }), onSuccess: done });
	const imp = useMutation({ mutationFn: () => api('/api/people/import', { body: { text: paste } }), onSuccess: (r: any) => { setPaste(''); done(); alert(`${r.added} added, ${r.updated} updated`); } });
	if (q.isLoading) return <Loading />;
	if (q.error) return <ErrorBox error={q.error} />;
	const people = q.data.people.filter((p: any) => !find || JSON.stringify(p).toLowerCase().includes(find.toLowerCase()));
	const field = (k: string, ph = '', w?: number) => <input value={edit[k] ?? ''} placeholder={ph} style={w ? { width: w } : undefined} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />;
	return (
		<div className="page">
			<div className="page-h"><h1><span className="kw">People</span> directory</h1></div>
			<p className="muted">Ties the names and addresses in the reports to a role, team, manager and deputy, so the scorecard groups by team, alerts reach a deputy when someone is away, and leavers still on report lists are found. Requested from Wheel King in SOW 2.2 (user list and roles).</p>
			<div className="filters">
				<input placeholder="Find" value={find} onChange={(e) => setFind(e.target.value)} />
				{isAdmin && <button className="btn primary" onClick={() => setEdit({ ...EMPTY })}>Add a person</button>}
			</div>
			<Card>
				<table className="tbl">
					<thead><tr><th>Name</th><th>Email</th><th>Also written as</th><th>Role</th><th>Team</th><th>Division</th><th>Manager</th><th>Deputy</th><th>Status</th>{isAdmin && <th></th>}</tr></thead>
					<tbody>
						{edit && !edit.id && <EditRow field={field} edit={edit} setEdit={setEdit} save={() => save.mutate({ ...edit })} cancel={() => setEdit(null)} />}
						{people.map((p: any) => edit?.id === p.id ? <EditRow key={p.id} field={field} edit={edit} setEdit={setEdit} save={() => save.mutate({ ...edit })} cancel={() => setEdit(null)} /> : (
							<tr key={p.id}><td><b>{p.name}</b></td><td className="small">{p.email}</td><td className="small">{(p.aliases || []).join('; ')}</td><td>{p.role}</td><td>{p.team}</td><td>{p.division}</td><td>{p.manager}</td><td>{p.deputy}</td>
								<td>{p.active ? 'active' : <span className="muted">left {p.left_on ? d(p.left_on) : ''}</span>}</td>
								{isAdmin && <td className="nowrap"><button className="btn small" onClick={() => setEdit({ ...p, aliases: (p.aliases || []).join('; '), left_on: p.left_on || '' })}>Edit</button> <button className="btn small" onClick={() => confirm(`Remove ${p.name}?`) && del.mutate(p.id)}>Remove</button></td>}</tr>))}
						{!people.length && !edit && <tr><td colSpan={10} className="empty">Nobody yet. Add people below from the names found in the reports, or paste Wheel King's staff list.</td></tr>}
					</tbody>
				</table>
			</Card>
			<div className="grid2">
				<Card title="Named in reports but not in the directory" right={<small className="muted">most lines first</small>}>
					<div className="scroll-300"><table className="tbl small"><tbody>{q.data.unknown.map((u: any) => (
						<tr key={u.pkey}><td><b>{u.name}</b></td><td className="num">{n(u.lines)} lines</td><td className="num">{n(u.reports)} reports</td><td className="small">{(u.teams || []).filter(Boolean).join(', ')}</td>
							<td>{isAdmin && <button className="btn small" onClick={() => setEdit({ ...EMPTY, name: u.name, aliases: u.person !== u.name ? u.person : '', team: (u.teams || []).filter(Boolean)[0] || '' })}>Add</button>}</td></tr>))}</tbody></table></div>
				</Card>
				{isAdmin && <Card title="Paste a staff list">
					<p className="small muted">One person per line: name, email, role, team, division, manager (commas or tabs; a header line is skipped). Existing names are updated.</p>
					<textarea rows={8} style={{ width: '100%' }} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'Nitin Sharma, nsharma@wheelkingtranshaul.com, Dispatcher, TEAM 1 (A), WK, Gurjinder Brar'} />
					<button className="btn primary" disabled={!paste.trim() || imp.isPending} onClick={() => imp.mutate()}>Import</button>
				</Card>}
			</div>
		</div>
	);
}

function EditRow({ field, edit, setEdit, save, cancel }: { field: (k: string, ph?: string, w?: number) => React.ReactNode; edit: any; setEdit: (v: any) => void; save: () => void; cancel: () => void }) {
	return (
		<tr>
			<td>{field('name', 'Name')}</td><td>{field('email', 'name@…')}</td><td>{field('aliases', 'NAME IN REPORTS; other spelling')}</td><td>{field('role', 'Dispatcher', 110)}</td>
			<td>{field('team', 'TEAM 2', 90)}</td><td>{field('division', 'WK', 60)}</td><td>{field('manager', '', 110)}</td><td>{field('deputy', '', 110)}</td>
			<td><label className="inline small"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> active</label>
				{!edit.active && <input type="date" value={edit.left_on || ''} onChange={(e) => setEdit({ ...edit, left_on: e.target.value })} />}</td>
			<td className="nowrap"><button className="btn small primary" onClick={save} disabled={!edit.name?.trim()}>Save</button> <button className="btn small" onClick={cancel}>Cancel</button></td>
		</tr>
	);
}

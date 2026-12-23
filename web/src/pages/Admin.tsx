import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Avatar, Modal, useAuth } from '../components/common';

interface AdminUser {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'member' | 'guest';
  active: boolean;
  created_at: string;
}

export function AdminPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState<AdminUser | null>(null);
  const [error, setError] = useState('');
  const [showGuests, setShowGuests] = useState(false);

  const load = useCallback(() => {
    api.get<{ users: AdminUser[] }>('/admin/users').then((d) => setUsers(d.users));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const update = async (u: AdminUser, change: Partial<AdminUser> & { password?: string }) => {
    setError('');
    try {
      await api.patch(`/admin/users/${u.id}`, change);
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const shown = users.filter((u) => showGuests || u.role !== 'guest');

  return (
    <div className="page">
      <div className="page-head">
        <h1>Users</h1>
        <span className="spacer" />
        <label className="row small muted">
          <input type="checkbox" checked={showGuests} onChange={(e) => setShowGuests(e.target.checked)} /> Show external reviewers
        </label>
        <button className="primary" onClick={() => setAdding(true)}>
          + Add user
        </button>
      </div>
      {error && <div className="error" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="card" style={{ overflow: 'hidden' }}>
        <table className="list">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u.id}>
                <td>
                  <div className="row">
                    <Avatar name={u.name} external={u.role === 'guest'} /> {u.name}
                  </div>
                </td>
                <td className="muted">{u.email}</td>
                <td>
                  {u.role === 'guest' ? (
                    <span className="badge plain">External</span>
                  ) : (
                    <select value={u.role} style={{ width: 120 }} disabled={u.id === me?.id} onChange={(e) => update(u, { role: e.target.value as AdminUser['role'] })}>
                      <option value="member">Member</option>
                      <option value="admin">Admin</option>
                    </select>
                  )}
                </td>
                <td>{u.active ? <span className="badge approved">Active</span> : <span className="badge plain">Deactivated</span>}</td>
                <td style={{ textAlign: 'right' }}>
                  {u.role !== 'guest' && (
                    <button className="small" onClick={() => setResetFor(u)}>
                      Reset password
                    </button>
                  )}{' '}
                  {u.id !== me?.id && (
                    <button className={`small${u.active ? ' danger' : ''}`} onClick={() => update(u, { active: !u.active })}>
                      {u.active ? 'Deactivate' : 'Reactivate'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && (
        <AddUserModal
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            load();
          }}
        />
      )}
      {resetFor && <ResetModal user={resetFor} onClose={() => setResetFor(null)} onSave={(pw) => update(resetFor, { password: pw }).then(() => setResetFor(null))} />}
    </div>
  );
}

function AddUserModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ name: '', email: '', role: 'member', password: '' });
  const [error, setError] = useState('');
  const save = async () => {
    try {
      await api.post('/admin/users', form);
      onDone();
    } catch (e: any) {
      setError(e.message);
    }
  };
  return (
    <Modal
      title="Add user"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={save}>
            Add user
          </button>
        </>
      }
    >
      {error && <div className="error">{error}</div>}
      <label className="field">
        Full name
        <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
      </label>
      <label className="field">
        Work email
        <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
      </label>
      <label className="field">
        Role
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
          <option value="member">Member: uploads proofs and reviews</option>
          <option value="admin">Admin: also manages users</option>
        </select>
      </label>
      <label className="field">
        Temporary password (8+ characters)
        <input type="text" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
      </label>
      <div className="small faint">Share the temporary password with the person directly. Company single sign-on can replace passwords later.</div>
    </Modal>
  );
}

function ResetModal({ user, onClose, onSave }: { user: AdminUser; onClose: () => void; onSave: (pw: string) => void }) {
  const [pw, setPw] = useState('');
  return (
    <Modal
      title={`Reset password for ${user.name}`}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={pw.length < 8} onClick={() => onSave(pw)}>
            Set password
          </button>
        </>
      }
    >
      <label className="field">
        New password (8+ characters)
        <input type="text" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
      </label>
    </Modal>
  );
}

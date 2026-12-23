import { useEffect, useState } from 'react';
import { api, type ReviewRole } from '../api';
import { Avatar } from './common';

export interface PickedReviewer {
  userId: number;
  role: ReviewRole;
}
interface DirUser {
  id: number;
  name: string;
  email: string;
}

/** Choose company colleagues as approvers, reviewers or viewers. */
export function ReviewerPicker({ value, onChange, excludeId }: { value: PickedReviewer[]; onChange: (v: PickedReviewer[]) => void; excludeId?: number }) {
  const [users, setUsers] = useState<DirUser[]>([]);
  const [search, setSearch] = useState('');

  useEffect(() => {
    api.get<{ users: DirUser[] }>('/users/directory').then((d) => setUsers(d.users));
  }, []);

  const picked = new Map(value.map((v) => [v.userId, v.role]));
  const matches = users
    .filter((u) => u.id !== excludeId && !picked.has(u.id))
    .filter((u) => !search || `${u.name} ${u.email}`.toLowerCase().includes(search.toLowerCase()))
    .slice(0, 6);

  return (
    <div className="stack" style={{ gap: 8 }}>
      {value.map((v) => {
        const u = users.find((x) => x.id === v.userId);
        if (!u) return null;
        return (
          <div key={v.userId} className="row">
            <Avatar name={u.name} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div>{u.name}</div>
              <div className="small faint">{u.email}</div>
            </div>
            <select
              value={v.role}
              style={{ width: 120 }}
              onChange={(e) => onChange(value.map((x) => (x.userId === v.userId ? { ...x, role: e.target.value as ReviewRole } : x)))}
            >
              <option value="approver">Approver</option>
              <option value="reviewer">Reviewer</option>
              <option value="viewer">Viewer</option>
            </select>
            <button className="ghost icon small" aria-label={`Remove ${u.name}`} onClick={() => onChange(value.filter((x) => x.userId !== v.userId))}>
              ✕
            </button>
          </div>
        );
      })}
      <input placeholder="Add people: type a name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
      {search && (
        <div className="card" style={{ overflow: 'hidden' }}>
          {matches.length === 0 && <div className="small muted" style={{ padding: 10 }}>No matching colleagues</div>}
          {matches.map((u) => (
            <button
              key={u.id}
              className="ghost"
              style={{ width: '100%', justifyContent: 'flex-start', borderRadius: 0, height: 40 }}
              onClick={() => {
                onChange([...value, { userId: u.id, role: value.some((v) => v.role === 'approver') ? 'reviewer' : 'approver' }]);
                setSearch('');
              }}
            >
              <Avatar name={u.name} /> {u.name} <span className="faint small">{u.email}</span>
            </button>
          ))}
        </div>
      )}
      <div className="small faint">Approvers give the deciding vote. Reviewers comment and can give an opinion. Viewers can only look.</div>
    </div>
  );
}

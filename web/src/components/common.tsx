import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { STATUS_LABEL, formatDate, isOverdue, type ProofStatus, type ProofSummary, type User } from '../api';

// ---------- signed-in user ----------
export const AuthContext = createContext<{ user: User | null; setUser: (u: User | null) => void }>({
  user: null,
  setUser: () => {},
});
export const useAuth = () => useContext(AuthContext);

// ---------- small pieces ----------
export function StatusBadge({ status }: { status: ProofStatus }) {
  return <span className={`badge ${status}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export function Avatar({ name, external }: { name: string; external?: boolean }) {
  return (
    <span className={`avatar${external ? ' ext' : ''}`} title={external ? `${name} (external)` : name}>
      {initials(name)}
    </span>
  );
}

export function DueDate({ date }: { date: string | null }) {
  if (!date) return <span className="faint">No due date</span>;
  return <span className={isOverdue(date) ? 'overdue' : ''}>Due {formatDate(date)}</span>;
}

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <span className="spacer" />
          <button className="ghost icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function ProofCard({ p }: { p: ProofSummary }) {
  const ready = p.version_status === 'ready';
  return (
    <Link to={`/proofs/${p.id}`} className="card proof-card">
      <div className="thumb" style={ready && p.version_id ? { backgroundImage: `url(/api/versions/${p.version_id}/thumb)` } : undefined}>
        {!ready && (p.version_status === 'failed' ? 'Could not process file' : 'Processing…')}
      </div>
      <div className="body">
        <div className="row">
          <span className="title" title={p.title}>
            {p.title}
          </span>
        </div>
        <div className="row wrap">
          <StatusBadge status={p.status} />
          {p.file_type && <span className="filetag">{p.file_type === 'image' ? 'IMG' : p.file_type === 'word' ? 'DOC' : 'PDF'}</span>}
          <span className="faint small">v{p.version_number}</span>
        </div>
        <div className="small muted row">
          <DueDate date={p.due_date} />
          <span className="spacer" />
          <span title="Open comments">💬 {p.open_comments}</span>
          <span title="Decisions made">
            ✓ {p.decided_count}/{p.reviewer_count}
          </span>
        </div>
      </div>
    </Link>
  );
}

export function ProofTable({ proofs, showProject }: { proofs: ProofSummary[]; showProject?: boolean }) {
  const navigate = useNavigate();
  if (!proofs.length) return <div className="card empty">Nothing here yet.</div>;
  return (
    <div className="card" style={{ overflow: 'hidden' }}>
      <table className="list">
        <thead>
          <tr>
            <th>Proof</th>
            {showProject && <th>Project</th>}
            <th>Status</th>
            <th>Version</th>
            <th>Due</th>
            <th>Open comments</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {proofs.map((p) => (
            <tr key={p.id} className="click" onClick={() => navigate(`/proofs/${p.id}`)}>
              <td>
                <Link to={`/proofs/${p.id}`} onClick={(e) => e.stopPropagation()}>
                  {p.title}
                </Link>
              </td>
              {showProject && <td className="muted">{p.project_name}</td>}
              <td>
                <StatusBadge status={p.status} />
              </td>
              <td className="muted">v{p.version_number}</td>
              <td>
                <DueDate date={p.due_date} />
              </td>
              <td className="muted">{p.open_comments}</td>
              <td className="muted small">{new Date(p.updated_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api, type User } from '../api';
import { useAuth } from '../components/common';

/** Landing page for external reviewers who open a secure review link. */
export function GuestEntryPage() {
  const { token } = useParams();
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [info, setInfo] = useState<{ title: string; email: string; role: string; proof_id: number } | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .get<{ title: string; email: string; role: string; proof_id: number }>(`/share/${token}`)
      .then(setInfo)
      .catch((e) => setError(e.message));
  }, [token]);

  // Staff who open a link while signed in go straight to the proof.
  useEffect(() => {
    if (user && user.role !== 'guest' && info) navigate(`/proofs/${info.proof_id}`, { replace: true });
  }, [user, info, navigate]);

  const enter = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const d = await api.post<{ user: User; proof_id: number }>(`/share/${token}/enter`, { name });
      setUser(d.user);
      navigate(`/proofs/${d.proof_id}`, { replace: true });
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  };

  const roleText = info?.role === 'approver' ? 'review and approve' : info?.role === 'reviewer' ? 'review and comment on' : 'view';

  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={enter}>
        <div className="brand">
          <img src="/favicon.svg" width={30} height={30} alt="" /> Proofing
        </div>
        {error && <div className="error">{error}</div>}
        {info && (
          <>
            <p>
              You have been invited to {roleText} <strong>{info.title}</strong>.
            </p>
            <p className="small muted">Invitation for {info.email}</p>
            <label className="field">
              Your name (shown next to your comments)
              <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoFocus />
            </label>
            <button className="primary" disabled={busy}>
              {busy ? 'Opening…' : 'Open proof'}
            </button>
          </>
        )}
        {!info && !error && <div className="spinner" />}
      </form>
    </div>
  );
}

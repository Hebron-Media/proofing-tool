import { useEffect, useState } from 'react';
import { api, type ProofSummary } from '../api';
import { ProofCard, ProofTable, useAuth } from '../components/common';

export function DashboardPage() {
  const { user } = useAuth();
  const [data, setData] = useState<{ pending: ProofSummary[]; mine: ProofSummary[]; shared: ProofSummary[] } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const load = () => api.get<typeof data>('/dashboard').then(setData).catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Hello, {user?.name.split(' ')[0]}</h1>
          <div className="muted" style={{ marginTop: 4 }}>
            {data ? `${data.pending.length} proof${data.pending.length === 1 ? '' : 's'} waiting for your review` : 'Loading…'}
          </div>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      {data && (
        <>
          <div className="section">
            <h2>Waiting for my review</h2>
            {data.pending.length ? (
              <div className="grid">
                {data.pending.map((p) => (
                  <ProofCard key={p.id} p={p} />
                ))}
              </div>
            ) : (
              <div className="card empty">You're all caught up. Nothing needs your review.</div>
            )}
          </div>
          {user?.role === 'guest' ? (
            <div className="section">
              <h2>Shared with me</h2>
              <ProofTable proofs={data.shared} />
            </div>
          ) : (
            <div className="section">
              <h2>Proofs I own</h2>
              <ProofTable proofs={data.mine} showProject />
            </div>
          )}
        </>
      )}
    </div>
  );
}

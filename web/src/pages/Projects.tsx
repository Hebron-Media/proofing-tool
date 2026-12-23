import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, STATUS_LABEL, type ProofStatus, type ProofSummary } from '../api';
import { Modal, ProofTable } from '../components/common';

interface Project {
  id: number;
  name: string;
  client: string;
  description: string;
  proof_count: number;
  open_count: number;
  last_activity: string | null;
  created_by_name: string;
}

export function ProjectsPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [results, setResults] = useState<ProofSummary[] | null>(null);

  useEffect(() => {
    api.get<{ projects: Project[] }>(`/projects?archived=${archived}`).then((d) => setProjects(d.projects));
  }, [archived]);

  useEffect(() => {
    if (!search && !status) return setResults(null);
    const t = setTimeout(() => {
      api.get<{ proofs: ProofSummary[] }>(`/search?q=${encodeURIComponent(search)}&status=${status}`).then((d) => setResults(d.proofs));
    }, 250);
    return () => clearTimeout(t);
  }, [search, status]);

  return (
    <div className="page">
      <div className="page-head">
        <h1>Projects</h1>
        <span className="spacer" />
        <button className="primary" onClick={() => setCreating(true)}>
          + New project
        </button>
      </div>

      <div className="row" style={{ marginBottom: 16 }}>
        <input placeholder="Find a proof by name or project…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 380 }} />
        <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 200 }}>
          <option value="">Any status</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k as ProofStatus}>
              {v}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <label className="row small muted">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived
        </label>
      </div>

      {results ? (
        <div className="section">
          <h2>{results.length} matching proofs</h2>
          <ProofTable proofs={results} showProject />
        </div>
      ) : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <table className="list">
            <thead>
              <tr>
                <th>Project</th>
                <th>Client</th>
                <th>Proofs</th>
                <th>Open</th>
                <th>Last activity</th>
                <th>Created by</th>
              </tr>
            </thead>
            <tbody>
              {projects?.map((p) => (
                <tr key={p.id} className="click" onClick={() => navigate(`/projects/${p.id}`)}>
                  <td>
                    <strong>{p.name}</strong>
                    {p.description && <div className="small faint">{p.description}</div>}
                  </td>
                  <td className="muted">{p.client || '—'}</td>
                  <td>{p.proof_count}</td>
                  <td>{p.open_count}</td>
                  <td className="muted small">{p.last_activity ? new Date(p.last_activity).toLocaleDateString() : '—'}</td>
                  <td className="muted small">{p.created_by_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {projects && projects.length === 0 && <div className="empty">No projects yet. Create one to start uploading proofs.</div>}
        </div>
      )}

      {creating && <NewProjectModal onClose={() => setCreating(false)} onCreated={(id) => navigate(`/projects/${id}`)} />}
    </div>
  );
}

function NewProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const [name, setName] = useState('');
  const [client, setClient] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    try {
      const d = await api.post<{ project: { id: number } }>('/projects', { name, client, description });
      onCreated(d.project.id);
    } catch (err: any) {
      setError(err.message);
    }
  };
  return (
    <Modal
      title="New project"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" onClick={() => submit()} disabled={!name.trim()}>
            Create project
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="stack">
        {error && <div className="error">{error}</div>}
        <label className="field">
          Project name
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
        </label>
        <label className="field">
          Client
          <input value={client} onChange={(e) => setClient(e.target.value)} />
        </label>
        <label className="field">
          Description
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}

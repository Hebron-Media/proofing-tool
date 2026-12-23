import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ACCEPT, api, uploadWithProgress, type ProofSummary } from '../api';
import { Modal, ProofCard, useAuth } from '../components/common';
import { ReviewerPicker, type PickedReviewer } from '../components/ReviewerPicker';

interface ProjectInfo {
  id: number;
  name: string;
  client: string;
  description: string;
  archived: boolean;
  created_by: number;
}

export function ProjectPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [project, setProject] = useState<ProjectInfo | null>(null);
  const [proofs, setProofs] = useState<ProofSummary[]>([]);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [filter, setFilter] = useState('');

  const load = useCallback(() => {
    api
      .get<{ project: ProjectInfo; proofs: ProofSummary[] }>(`/projects/${id}`)
      .then((d) => {
        setProject(d.project);
        setProofs(d.proofs);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Refresh while files are still being processed.
  useEffect(() => {
    if (!proofs.some((p) => p.version_status === 'processing')) return;
    const t = setTimeout(load, 3000);
    return () => clearTimeout(t);
  }, [proofs, load]);

  if (error) return <div className="page"><div className="error">{error}</div></div>;
  if (!project) return <div className="page"><div className="spinner" /></div>;

  const canEdit = user?.role === 'admin' || user?.id === project.created_by;
  const shown = filter ? proofs.filter((p) => p.status === filter) : proofs;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="crumbs">
            <Link to="/projects">Projects</Link> / {project.client || 'No client'}
          </div>
          <h1>{project.name}</h1>
          {project.description && <div className="muted" style={{ marginTop: 4 }}>{project.description}</div>}
        </div>
        <span className="spacer" />
        {canEdit && (
          <button
            onClick={async () => {
              await api.patch(`/projects/${project.id}`, { archived: !project.archived });
              load();
            }}
          >
            {project.archived ? 'Restore project' : 'Archive project'}
          </button>
        )}
        <button className="primary" onClick={() => setUploading(true)}>
          + Upload proofs
        </button>
      </div>

      <div className="row" style={{ marginBottom: 16 }}>
        {[
          ['', 'All'],
          ['in_review', 'In review'],
          ['changes_required', 'Changes required'],
          ['approved', 'Approved'],
        ].map(([k, label]) => (
          <button key={k} className={`small${filter === k ? ' active' : ''}`} onClick={() => setFilter(k)}>
            {label} ({k ? proofs.filter((p) => p.status === k).length : proofs.length})
          </button>
        ))}
      </div>

      {shown.length ? (
        <div className="grid">
          {shown.map((p) => (
            <ProofCard key={p.id} p={p} />
          ))}
        </div>
      ) : (
        <div className="card empty">
          {proofs.length ? 'No proofs with this status.' : 'No proofs yet. Upload Word, PDF, JPG or PNG files to start a review.'}
        </div>
      )}

      {uploading && (
        <UploadModal
          projectId={project.id}
          onClose={() => setUploading(false)}
          onDone={() => {
            setUploading(false);
            load();
          }}
        />
      )}
    </div>
  );
}

function UploadModal({ projectId, onClose, onDone }: { projectId: number; onClose: () => void; onDone: () => void }) {
  const { user } = useAuth();
  const [files, setFiles] = useState<File[]>([]);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [reviewers, setReviewers] = useState<PickedReviewer[]>([]);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const ok = Array.from(list).filter((f) => /\.(pdf|docx?|jpe?g|png)$/i.test(f.name));
    if (ok.length < list.length) setError('Some files were skipped. Accepted types: Word, PDF, JPG, PNG.');
    setFiles((prev) => [...prev, ...ok].slice(0, 20));
  };

  const submit = async () => {
    setError('');
    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    if (files.length === 1 && title.trim()) form.append('title', title.trim());
    if (due) form.append('due_date', due);
    form.append('reviewers', JSON.stringify(reviewers));
    try {
      setProgress(0);
      await uploadWithProgress(`/projects/${projectId}/proofs`, form, setProgress);
      onDone();
    } catch (e: any) {
      setError(e.message);
      setProgress(null);
    }
  };

  return (
    <Modal
      title="Upload proofs"
      wide
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!files.length || progress !== null} onClick={submit}>
            {progress !== null ? `Uploading ${progress}%` : `Upload ${files.length || ''} ${files.length === 1 ? 'file' : 'files'}`}
          </button>
        </>
      }
    >
      {error && <div className="error">{error}</div>}
      <div
        className={`dropzone${over ? ' over' : ''}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <strong>Drop files here or click to browse</strong>
        <div className="small" style={{ marginTop: 4 }}>
          Word (.docx, .doc), PDF, JPG or PNG. Up to 20 files; each becomes its own proof.
        </div>
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => addFiles(e.target.files)} />
      </div>
      {files.length > 0 && (
        <div className="filelist">
          {files.map((f, i) => (
            <div key={i} className="row">
              <span>📄 {f.name}</span>
              <span className="faint small">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
              <span className="spacer" />
              <button className="ghost small" onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {progress !== null && (
        <div className="progress">
          <div style={{ width: `${progress}%` }} />
        </div>
      )}
      {files.length === 1 && (
        <label className="field">
          Proof title
          <input placeholder={files[0]!.name.replace(/\.[^.]+$/, '')} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
      )}
      <label className="field" style={{ maxWidth: 220 }}>
        Review due date
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </label>
      <div className="field" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span className="small muted" style={{ fontWeight: 500 }}>
          Reviewers
        </span>
        <ReviewerPicker value={reviewers} onChange={setReviewers} excludeId={user?.id} />
      </div>
    </Modal>
  );
}

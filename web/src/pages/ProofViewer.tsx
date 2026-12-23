import { forwardRef, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ACCEPT,
  api,
  DECISION_LABEL,
  timeAgo,
  uploadWithProgress,
  type Comment,
  type Decision,
  type ProofDetail,
  type ReviewRole,
  type Shape,
} from '../api';
import { Avatar, DueDate, Modal, StatusBadge, useAuth } from '../components/common';
import { MarkupCanvas, type Tool } from '../components/MarkupCanvas';
import { ReviewerPicker, type PickedReviewer } from '../components/ReviewerPicker';

const COLORS = ['#e5484d', '#f76b15', '#3b5bdb', '#2b8a3e'];

export function ProofViewer() {
  const { id } = useParams();
  const proofId = Number(id);
  const { user } = useAuth();
  const navigate = useNavigate();

  const [detail, setDetail] = useState<ProofDetail | null>(null);
  const [error, setError] = useState('');
  const [versionId, setVersionId] = useState<number | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [pageNo, setPageNo] = useState(1);
  const [zoom, setZoom] = useState<'fit' | number>('fit');
  const [tool, setTool] = useState<Tool>('rect');
  const [color, setColor] = useState(COLORS[0]!);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [composing, setComposing] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [modal, setModal] = useState<null | 'version' | 'share' | 'reviewers' | 'activity'>(null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const [wrapSize, setWrapSize] = useState({ w: 800, h: 600 });

  // ---------- data ----------
  const loadDetail = useCallback(async () => {
    try {
      const d = await api.get<ProofDetail>(`/proofs/${proofId}`);
      setDetail(d);
      setVersionId((cur) => (cur && d.versions.some((v) => v.id === cur) ? cur : d.versions.at(-1)?.id ?? null));
      return d;
    } catch (e: any) {
      setError(e.message);
    }
  }, [proofId]);

  const loadComments = useCallback(async () => {
    if (!versionId) return;
    const d = await api.get<{ comments: Comment[] }>(`/proofs/${proofId}/comments?version=${versionId}`);
    setComments(d.comments);
  }, [proofId, versionId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);
  useEffect(() => {
    loadComments();
  }, [loadComments]);

  const version = detail?.versions.find((v) => v.id === versionId) ?? null;
  const latest = detail?.versions.at(-1) ?? null;
  const isLatest = !!version && version.id === latest?.id;

  // Poll: quickly while a file is processing, slowly otherwise (picks up others' comments and decisions).
  useEffect(() => {
    const processing = detail?.versions.some((v) => v.status === 'processing');
    const t = setInterval(
      () => {
        loadDetail();
        if (!composing) loadComments();
      },
      processing ? 3000 : 15000,
    );
    return () => clearInterval(t);
  }, [detail, composing, loadDetail, loadComments]);

  // Reset page and markup when switching version.
  useEffect(() => {
    setPageNo(1);
    setDraft(null);
    setComposing(false);
    setSelectedId(null);
  }, [versionId]);

  // ---------- layout / zoom ----------
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWrapSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setWrapSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [detail]);

  const page = version?.pages[pageNo - 1];
  const fitScale = page ? Math.min((wrapSize.w - 48) / page.w, (wrapSize.h - 140) / page.h) : 1;
  const scale = zoom === 'fit' ? Math.max(0.05, fitScale) : zoom;
  const dispW = page ? Math.round(page.w * scale) : 0;
  const dispH = page ? Math.round(page.h * scale) : 0;
  const zoomBy = (f: number) => setZoom(Math.min(6, Math.max(0.1, +(scale * f).toFixed(3))));

  // ---------- permissions ----------
  const role: ReviewRole | null = detail?.me.reviewRole ?? null;
  const canComment =
    !!detail && isLatest && version?.status === 'ready' && !detail.proof.locked && role !== 'viewer' && !(user?.role === 'guest' && !role);
  const canDecide = !!detail && isLatest && (role === 'approver' || role === 'reviewer') && !detail.proof.locked && version?.status === 'ready';

  // ---------- comments ----------
  const topLevel = useMemo(() => comments.filter((c) => !c.parent_id).sort((a, b) => (a.pin_number ?? 0) - (b.pin_number ?? 0)), [comments]);
  const repliesOf = (cid: number) => comments.filter((c) => c.parent_id === cid);
  const onPage = topLevel.filter((c) => c.page === pageNo && (showResolved || !c.resolved || c.id === selectedId));
  const listed = topLevel.filter((c) => showResolved || !c.resolved);
  const openCount = topLevel.filter((c) => !c.resolved).length;

  const threadRefs = useRef(new Map<number, HTMLDivElement>());
  const select = (cid: number | null) => {
    setSelectedId(cid);
    if (cid) {
      const c = topLevel.find((x) => x.id === cid);
      if (c && c.page !== pageNo) setPageNo(c.page);
      requestAnimationFrame(() => threadRefs.current.get(cid)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
  };

  const onDraft = (s: Shape | null, done: boolean) => {
    setDraft(s);
    if (done && s) {
      setComposing(true);
      setSelectedId(null);
    }
  };

  const cancelDraft = () => {
    setDraft(null);
    setComposing(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      if (e.key === 'Escape') cancelDraft();
      if (e.key === 'ArrowRight' && version && pageNo < version.page_count) setPageNo(pageNo + 1);
      if (e.key === 'ArrowLeft' && pageNo > 1) setPageNo(pageNo - 1);
      if (e.key === '+' || e.key === '=') zoomBy(1.25);
      if (e.key === '-') zoomBy(0.8);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (error) {
    return (
      <div className="page">
        <div className="error">{error}</div>
        <p style={{ marginTop: 12 }}>
          <Link to="/">Back to dashboard</Link>
        </p>
      </div>
    );
  }
  if (!detail || !version) return <div className="center-msg" style={{ marginTop: '30vh' }}><div className="spinner" />Loading proof…</div>;

  const { proof, reviewers, me } = detail;

  return (
    <div className="viewer">
      {/* ---------- top bar ---------- */}
      <div className="vbar">
        <button className="ghost small" onClick={() => (user?.role === 'guest' ? navigate('/') : navigate(`/projects/${proof.project_id}`))} title="Back">
          ←
        </button>
        <div style={{ minWidth: 0 }}>
          <div className="small faint">{user?.role === 'guest' ? 'Shared with you' : proof.project_name}</div>
          <div className="title" title={proof.title}>
            {proof.title}
          </div>
        </div>
        <StatusBadge status={proof.status} />
        {proof.locked && <span className="badge plain">🔒 Locked</span>}
        <span className="small muted">
          <DueDate date={proof.due_date} />
        </span>
        <div className="divider" />
        <select value={version.id} onChange={(e) => setVersionId(Number(e.target.value))} title="Version">
          {detail.versions
            .slice()
            .reverse()
            .map((v) => (
              <option key={v.id} value={v.id}>
                v{v.number}
                {v.id === latest?.id ? ' (current)' : ''} · {new Date(v.created_at).toLocaleDateString()}
              </option>
            ))}
        </select>
        {version.page_count > 1 && (
          <div className="row" style={{ gap: 4 }}>
            <button className="small" disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)}>
              ‹
            </button>
            <span className="small">
              Page {pageNo} of {version.page_count}
            </span>
            <button className="small" disabled={pageNo >= version.page_count} onClick={() => setPageNo(pageNo + 1)}>
              ›
            </button>
          </div>
        )}
        <div className="row" style={{ gap: 4 }}>
          <button className="small" onClick={() => zoomBy(0.8)} aria-label="Zoom out">
            −
          </button>
          <button className={`small${zoom === 'fit' ? ' active' : ''}`} onClick={() => setZoom('fit')}>
            Fit
          </button>
          <button className="small" onClick={() => setZoom(1)} title="Actual size">
            {Math.round(scale * 100)}%
          </button>
          <button className="small" onClick={() => zoomBy(1.25)} aria-label="Zoom in">
            +
          </button>
        </div>
        <span className="spacer" />
        <button className="small" onClick={() => setModal('activity')}>
          Activity
        </button>
        {me.canDownload && (
          <a className="btn small" href={`/api/versions/${version.id}/original`}>
            Download
          </a>
        )}
        {me.canManage && (
          <>
            <button className="small" onClick={() => setModal('reviewers')}>
              Reviewers
            </button>
            <button className="small" onClick={() => setModal('share')}>
              Share externally
            </button>
            <button
              className="small"
              onClick={async () => {
                await api.patch(`/proofs/${proof.id}`, { locked: !proof.locked });
                loadDetail();
              }}
            >
              {proof.locked ? 'Unlock' : 'Lock'}
            </button>
            <button className="small primary" onClick={() => setModal('version')}>
              Upload new version
            </button>
          </>
        )}
      </div>

      <div className="vmain">
        {/* ---------- page thumbnails ---------- */}
        {version.status === 'ready' && version.page_count > 1 ? (
          <div className="pages">
            {version.pages.map((_, i) => (
              <button key={i} className={pageNo === i + 1 ? 'active' : ''} onClick={() => setPageNo(i + 1)}>
                <img loading="lazy" src={`/api/versions/${version.id}/pages/${i + 1}`} alt={`Page ${i + 1}`} />
                {i + 1}
                {topLevel.some((c) => c.page === i + 1 && !c.resolved) && ` · ${topLevel.filter((c) => c.page === i + 1 && !c.resolved).length} 💬`}
              </button>
            ))}
          </div>
        ) : (
          <div />
        )}

        {/* ---------- canvas ---------- */}
        <div className="stagewrap" ref={wrapRef}>
          {version.status === 'processing' && (
            <div className="center-msg">
              <div className="spinner" />
              Preparing pages for review… Word files can take up to a minute.
            </div>
          )}
          {version.status === 'failed' && (
            <div className="center-msg">
              <div className="error">This file could not be processed: {version.error}</div>
              <p className="small" style={{ marginTop: 8 }}>
                Try saving it again as PDF and uploading a new version.
              </p>
            </div>
          )}
          {version.status === 'ready' && page && (
            <>
              <div className="inner">
                <MarkupCanvas
                  src={`/api/versions/${version.id}/pages/${pageNo}`}
                  width={dispW}
                  height={dispH}
                  comments={onPage}
                  selectedId={selectedId}
                  onSelect={select}
                  tool={tool}
                  color={color}
                  draft={draft}
                  onDraft={onDraft}
                  canDraw={canComment}
                />
              </div>
              {canComment && (
                <div className="toolbar">
                  {(
                    [
                      ['select', '↖ Select'],
                      ['pin', '📍 Pin'],
                      ['rect', '▭ Box'],
                      ['arrow', '↗ Arrow'],
                      ['draw', '✎ Pen'],
                    ] as [Tool, string][]
                  ).map(([t, label]) => (
                    <button key={t} className={tool === t ? 'active' : ''} onClick={() => setTool(t)}>
                      {label}
                    </button>
                  ))}
                  <span className="sep" />
                  {COLORS.map((c) => (
                    <button key={c} className={color === c ? 'on' : ''} onClick={() => setColor(c)} aria-label={`Colour ${c}`}>
                      <span className="swatch" style={{ background: c }} />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* ---------- side panel ---------- */}
        <div className="side">
          {!isLatest && (
            <div className="block notice">
              You are viewing an older version (v{version.number}). Comments and decisions are only possible on the current version.{' '}
              <button className="small" onClick={() => setVersionId(latest!.id)}>
                Go to v{latest!.number}
              </button>
            </div>
          )}
          {canDecide && <DecisionBox proofId={proof.id} current={reviewers.find((r) => r.user_id === user?.id)?.decision ?? null} onDone={loadDetail} />}

          <div className="block">
            <h3>Review progress</h3>
            {reviewers.length === 0 && <div className="small muted">No reviewers yet.{me.canManage ? ' Use “Reviewers” to add people.' : ''}</div>}
            {reviewers.map((r) => (
              <div key={r.user_id} className="reviewer" title={r.decision_note ?? ''}>
                <Avatar name={r.name} external={r.external} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div>
                    {r.name} <span className="faint small">· {r.role}</span>
                  </div>
                  {r.decision_note && <div className="small muted">“{r.decision_note}”</div>}
                </div>
                {r.role === 'viewer' ? null : r.decision ? (
                  <span className={`dec ${r.decision}`}>{DECISION_LABEL[r.decision]}</span>
                ) : (
                  <span className="dec pending">Pending</span>
                )}
              </div>
            ))}
            <div className="small faint" style={{ marginTop: 6 }}>
              Owner: {proof.owner_name} · v{version.number} uploaded by {version.created_by_name} {timeAgo(version.created_at)} · {version.original_name}
            </div>
          </div>

          {composing && (
            <Composer
              title={draft ? `New comment on page ${pageNo}` : `General comment on page ${pageNo}`}
              onCancel={cancelDraft}
              onSave={async (body) => {
                const d = await api.post<{ comment: Comment }>(`/proofs/${proof.id}/comments`, {
                  versionId: version.id,
                  body,
                  page: pageNo,
                  shape: draft ?? undefined,
                  color,
                });
                cancelDraft();
                await loadComments();
                setSelectedId(d.comment.id);
              }}
            />
          )}

          <div className="block row">
            <h3 style={{ margin: 0 }}>Comments ({openCount} open)</h3>
            <span className="spacer" />
            <label className="row small muted">
              <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved
            </label>
          </div>
          {canComment && !composing && (
            <div className="block" style={{ paddingTop: 10, paddingBottom: 10 }}>
              <div className="small muted" style={{ marginBottom: 6 }}>
                Draw on the file to comment on a spot, or
              </div>
              <button className="small" onClick={() => { setDraft(null); setComposing(true); }}>
                + Add a general comment
              </button>
            </div>
          )}
          {listed.length === 0 && <div className="empty small">No comments yet.</div>}
          {listed.map((c) => (
            <Thread
              key={c.id}
              ref={(el) => {
                if (el) threadRefs.current.set(c.id, el);
                else threadRefs.current.delete(c.id);
              }}
              c={c}
              replies={repliesOf(c.id)}
              selected={selectedId === c.id}
              onSelect={() => select(c.id)}
              canReply={canComment}
              canResolve={(me.canManage || c.author_id === user?.id) && isLatest && !proof.locked}
              canDeleteFor={(cm) => cm.author_id === user?.id || user?.role === 'admin'}
              proofId={proof.id}
              versionId={version.id}
              onChange={loadComments}
            />
          ))}
        </div>
      </div>

      {modal === 'version' && (
        <NewVersionModal
          proofId={proof.id}
          nextNumber={(latest?.number ?? 0) + 1}
          onClose={() => setModal(null)}
          onDone={async () => {
            setModal(null);
            const d = await loadDetail();
            if (d) setVersionId(d.versions.at(-1)!.id);
          }}
        />
      )}
      {modal === 'share' && <ShareModal proofId={proof.id} onClose={() => setModal(null)} />}
      {modal === 'reviewers' && (
        <ReviewersModal
          proofId={proof.id}
          ownerId={proof.owner_id}
          initial={reviewers.filter((r) => !r.external).map((r) => ({ userId: r.user_id, role: r.role }))}
          onClose={() => setModal(null)}
          onDone={() => {
            setModal(null);
            loadDetail();
          }}
        />
      )}
      {modal === 'activity' && <ActivityDrawer proofId={proof.id} onClose={() => setModal(null)} />}
    </div>
  );
}

// ---------- pieces ----------

function Composer({ title, onSave, onCancel }: { title: string; onSave: (body: string) => Promise<void>; onCancel: () => void }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    if (!body.trim()) return;
    setBusy(true);
    try {
      await onSave(body.trim());
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <div className="composer">
      <h3>{title}</h3>
      {error && <div className="error" style={{ marginBottom: 8 }}>{error}</div>}
      <textarea
        autoFocus
        placeholder="Describe the change needed…"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
          if (e.key === 'Escape') onCancel();
        }}
      />
      <div className="row" style={{ marginTop: 8 }}>
        <span className="small faint">Ctrl+Enter to post</span>
        <span className="spacer" />
        <button className="small" onClick={onCancel}>
          Cancel
        </button>
        <button className="small primary" disabled={!body.trim() || busy} onClick={save}>
          Post comment
        </button>
      </div>
    </div>
  );
}


const Thread = forwardRef<
  HTMLDivElement,
  {
    c: Comment;
    replies: Comment[];
    selected: boolean;
    onSelect: () => void;
    canReply: boolean;
    canResolve: boolean;
    canDeleteFor: (c: Comment) => boolean;
    proofId: number;
    versionId: number;
    onChange: () => void;
  }
>(function Thread({ c, replies, selected, onSelect, canReply, canResolve, canDeleteFor, proofId, versionId, onChange }, ref) {
  const [reply, setReply] = useState('');
  const [replying, setReplying] = useState(false);

  const sendReply = async () => {
    if (!reply.trim()) return;
    await api.post(`/proofs/${proofId}/comments`, { versionId, parentId: c.id, body: reply.trim() });
    setReply('');
    setReplying(false);
    onChange();
  };
  const remove = async (cm: Comment) => {
    if (!confirm('Delete this comment?')) return;
    await api.del(`/comments/${cm.id}`);
    onChange();
  };

  return (
    <div ref={ref} className={`thread${selected ? ' sel' : ''}${c.resolved ? ' resolved' : ''}`} onClick={onSelect}>
      <div className="row">
        <span className="pinno" style={{ background: c.resolved ? '#8a95a5' : c.color }}>
          {c.pin_number}
        </span>
        <strong className="small">{c.author_name}</strong>
        {c.author_external && <span className="badge plain">External</span>}
        <span className="faint small">
          {timeAgo(c.created_at)} · p.{c.page}
          {!c.shape && ' · general'}
        </span>
        <span className="spacer" />
        {c.resolved && <span className="small" style={{ color: 'var(--good)' }}>✓ Resolved</span>}
      </div>
      <p className="cbody">{c.body}</p>
      {replies.map((r) => (
        <div key={r.id} className="reply">
          <div className="row">
            <strong className="small">{r.author_name}</strong>
            {r.author_external && <span className="badge plain">External</span>}
            <span className="faint small">{timeAgo(r.created_at)}</span>
            <span className="spacer" />
            {canDeleteFor(r) && (
              <button className="ghost small" onClick={(e) => { e.stopPropagation(); remove(r); }}>
                Delete
              </button>
            )}
          </div>
          <p className="cbody">{r.body}</p>
        </div>
      ))}
      {selected && (
        <div style={{ marginTop: 10 }} onClick={(e) => e.stopPropagation()}>
          {replying ? (
            <>
              <textarea autoFocus placeholder="Write a reply…" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && sendReply()} />
              <div className="row" style={{ marginTop: 6 }}>
                <span className="spacer" />
                <button className="small" onClick={() => setReplying(false)}>
                  Cancel
                </button>
                <button className="small primary" disabled={!reply.trim()} onClick={sendReply}>
                  Reply
                </button>
              </div>
            </>
          ) : (
            <div className="row">
              {canReply && (
                <button className="small" onClick={() => setReplying(true)}>
                  Reply
                </button>
              )}
              {canResolve && (
                <button
                  className="small"
                  onClick={async () => {
                    await api.patch(`/comments/${c.id}`, { resolved: !c.resolved });
                    onChange();
                  }}
                >
                  {c.resolved ? 'Reopen' : '✓ Resolve'}
                </button>
              )}
              <span className="spacer" />
              {canDeleteFor(c) && (
                <button className="ghost small danger" onClick={() => remove(c)}>
                  Delete
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

function DecisionBox({ proofId, current, onDone }: { proofId: number; current: Decision | null; onDone: () => void }) {
  const [choice, setChoice] = useState<Decision | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (d: Decision, n: string) => {
    setBusy(true);
    setError('');
    try {
      await api.post(`/proofs/${proofId}/decision`, { decision: d, note: n });
      setChoice(null);
      setNote('');
      onDone();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="block">
      <h3>Your decision</h3>
      {current && !choice && (
        <p className="small">
          You marked this <span className={`dec ${current}`}>{DECISION_LABEL[current]}</span>. You can change it below.
        </p>
      )}
      {error && <div className="error" style={{ marginBottom: 8 }}>{error}</div>}
      <div className="decision-btns">
        <button className={`approve${(choice ?? current) === 'approved' ? ' on' : ''}`} disabled={busy} onClick={() => submit('approved', '')}>
          ✓ Approve
        </button>
        <button className={`awc${(choice ?? current) === 'approved_with_changes' ? ' on' : ''}`} disabled={busy} onClick={() => setChoice('approved_with_changes')}>
          ✓ Approve with changes
        </button>
        <button className={`cr${(choice ?? current) === 'changes_required' ? ' on' : ''}`} disabled={busy} onClick={() => setChoice('changes_required')}>
          ✕ Changes required
        </button>
      </div>
      {choice && (
        <div style={{ marginTop: 10 }}>
          <textarea autoFocus placeholder="Summarise the changes needed (required)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="row" style={{ marginTop: 6 }}>
            <span className="spacer" />
            <button className="small" onClick={() => setChoice(null)}>
              Cancel
            </button>
            <button className="small primary" disabled={!note.trim() || busy} onClick={() => submit(choice, note.trim())}>
              Submit decision
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function NewVersionModal({ proofId, nextNumber, onClose, onDone }: { proofId: number; nextNumber: number; onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const submit = async () => {
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
      setProgress(0);
      await uploadWithProgress(`/proofs/${proofId}/versions`, form, setProgress);
      onDone();
    } catch (e: any) {
      setError(e.message);
      setProgress(null);
    }
  };
  return (
    <Modal
      title={`Upload version ${nextNumber}`}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!file || progress !== null} onClick={submit}>
            {progress !== null ? `Uploading ${progress}%` : 'Upload'}
          </button>
        </>
      }
    >
      {error && <div className="error">{error}</div>}
      <input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      {progress !== null && (
        <div className="progress">
          <div style={{ width: `${progress}%` }} />
        </div>
      )}
      <div className="notice">Uploading a new version restarts the review. Everyone's decisions are cleared, and earlier versions and their comments stay available.</div>
    </Modal>
  );
}

interface ShareLink {
  token: string;
  email: string;
  role: string;
  expires_at: string;
  revoked: boolean;
  url: string;
}

function ShareModal({ proofId, onClose }: { proofId: number; onClose: () => void }) {
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('approver');
  const [days, setDays] = useState(14);
  const [message, setMessage] = useState('');
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => api.get<{ links: ShareLink[] }>(`/proofs/${proofId}/share`).then((d) => setLinks(d.links)), [proofId]);
  useEffect(() => {
    load();
  }, [load]);

  const create = async () => {
    setError('');
    try {
      const d = await api.post<{ url: string }>(`/proofs/${proofId}/share`, { email, role, days, message: message || undefined });
      setCreated(d.url);
      setEmail('');
      setMessage('');
      load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const active = links.filter((l) => !l.revoked && new Date(l.expires_at) > new Date());

  return (
    <Modal title="Share with an external reviewer" wide onClose={onClose}>
      <p className="small muted">Each person gets their own secure link. They enter their name once and can only see this proof. No account is needed.</p>
      {error && <div className="error">{error}</div>}
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: 2, minWidth: 200 }}>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="client@company.com" />
        </label>
        <label className="field" style={{ width: 140 }}>
          Access
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="approver">Approver</option>
            <option value="reviewer">Reviewer</option>
            <option value="viewer">View only</option>
          </select>
        </label>
        <label className="field" style={{ width: 110 }}>
          Expires in
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[3, 7, 14, 30, 60, 90].map((d) => (
              <option key={d} value={d}>
                {d} days
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        Message (optional, included in the email)
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} style={{ minHeight: 50 }} />
      </label>
      <div className="row">
        <span className="spacer" />
        <button className="primary" disabled={!email} onClick={create}>
          Create link and send
        </button>
      </div>
      {created && (
        <div className="notice">
          Link created and emailed. You can also copy it:
          <div className="row" style={{ marginTop: 6 }}>
            <input readOnly value={created} onFocus={(e) => e.target.select()} />
            <button className="small" onClick={() => navigator.clipboard?.writeText(created)}>
              Copy
            </button>
          </div>
        </div>
      )}
      {active.length > 0 && (
        <div>
          <h3>Active links</h3>
          {active.map((l) => (
            <div key={l.token} className="row" style={{ padding: '6px 0', borderTop: '1px solid var(--line)' }}>
              <div style={{ flex: 1 }}>
                <div>{l.email}</div>
                <div className="small faint">
                  {l.role} · expires {new Date(l.expires_at).toLocaleDateString()}
                </div>
              </div>
              <button className="small" onClick={() => navigator.clipboard?.writeText(l.url)}>
                Copy link
              </button>
              <button
                className="small danger"
                onClick={async () => {
                  await api.del(`/proofs/${proofId}/share/${l.token}`);
                  load();
                }}
              >
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

function ReviewersModal({ proofId, ownerId, initial, onClose, onDone }: { proofId: number; ownerId: number; initial: PickedReviewer[]; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState('');
  return (
    <Modal
      title="Reviewers"
      wide
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button
            className="primary"
            onClick={async () => {
              try {
                await api.put(`/proofs/${proofId}/reviewers`, { reviewers: value });
                onDone();
              } catch (e: any) {
                setError(e.message);
              }
            }}
          >
            Save reviewers
          </button>
        </>
      }
    >
      {error && <div className="error">{error}</div>}
      <ReviewerPicker value={value} onChange={setValue} excludeId={ownerId} />
      <div className="small faint">External reviewers are managed under “Share externally”.</div>
    </Modal>
  );
}

function ActivityDrawer({ proofId, onClose }: { proofId: number; onClose: () => void }) {
  const [items, setItems] = useState<{ id: number; action: string; detail: string; created_at: string; user_name: string | null }[]>([]);
  useEffect(() => {
    api.get<{ activity: typeof items }>(`/proofs/${proofId}/activity`).then((d) => setItems(d.activity));
  }, [proofId]);
  return (
    <>
      <div className="backdrop" style={{ background: 'rgba(0,0,0,0.15)' }} onClick={onClose} />
      <div className="drawer">
        <div className="modal-head">
          <h2>Activity</h2>
          <span className="spacer" />
          <button className="ghost icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="list">
          {items.map((a) => (
            <div key={a.id} className="act">
              <strong>{a.user_name ?? 'System'}</strong> {a.action}
              {a.detail && <div className="muted">{a.detail}</div>}
              <div className="faint small">{new Date(a.created_at).toLocaleString()}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

import { Router } from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import { q, one, pool, logActivity } from '../db.js';
import { requireStaff, requireUser, canView, canManage, reviewRole } from '../auth.js';
import { config } from '../config.js';
import { detectType, renderPages, ACCEPTED_EXTENSIONS, FileType } from '../convert.js';
import { sendEmail } from '../notify.js';

export const proofRoutes = Router();

const upload = multer({
  dest: path.join(config.storageDir, 'tmp'),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 20 },
  fileFilter: (_req, file, cb) => {
    // Browsers send file names as latin1; restore UTF-8 names (e.g. non-English file names).
    file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
    cb(null, detectType(file.originalname) !== null);
  },
});

const versionDir = (proofId: number, number: number) => path.join(config.storageDir, 'proofs', String(proofId), `v${number}`);

// ---------- background processing (max 2 conversions at a time) ----------
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= 2) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await fn();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function processVersion(versionId: number) {
  const v = await one<{ proof_id: number; number: number; original_path: string; file_type: FileType }>(
    'SELECT proof_id, number, original_path, file_type FROM proof_versions WHERE id = $1',
    [versionId],
  );
  if (!v) return;
  try {
    const pages = await slot(() => renderPages(v.original_path, v.file_type, versionDir(v.proof_id, v.number)));
    await q("UPDATE proof_versions SET status = 'ready', pages = $1, page_count = $2 WHERE id = $3", [JSON.stringify(pages), pages.length, versionId]);
    await q("UPDATE proofs SET status = 'in_review', updated_at = now() WHERE id = $1 AND status IN ('processing','failed')", [v.proof_id]);
    await notifyReviewers(v.proof_id, v.number);
  } catch (err: any) {
    console.error('Processing failed', err);
    await q("UPDATE proof_versions SET status = 'failed', error = $1 WHERE id = $2", [String(err?.message ?? err).slice(0, 500), versionId]);
    await q("UPDATE proofs SET status = 'failed', updated_at = now() WHERE id = $1 AND status = 'processing'", [v.proof_id]);
  }
}

async function notifyReviewers(proofId: number, versionNumber: number) {
  const proof = await one<{ title: string; due_date: string | null; owner: string }>(
    'SELECT p.title, p.due_date, u.name AS owner FROM proofs p JOIN users u ON u.id = p.owner_id WHERE p.id = $1',
    [proofId],
  );
  const people = await q<{ email: string; role: string }>(
    "SELECT u.email, r.role FROM proof_reviewers r JOIN users u ON u.id = r.user_id WHERE r.proof_id = $1 AND u.role <> 'guest' AND u.active",
    [proofId],
  );
  for (const p of people) {
    await sendEmail(
      p.email,
      `${versionNumber > 1 ? `New version (v${versionNumber})` : 'Review requested'}: ${proof?.title}`,
      `${proof?.owner} has asked you to ${p.role === 'viewer' ? 'see' : 'review'} "${proof?.title}" (version ${versionNumber}).` +
        (proof?.due_date ? `\nDue: ${proof.due_date}` : '') +
        `\n\nOpen it: ${config.publicUrl}/proofs/${proofId}`,
    );
  }
}

/** Works out the overall proof status from the decision-makers' decisions. */
export async function recomputeStatus(proofId: number) {
  const rows = await q<{ role: string; decision: string | null }>('SELECT role, decision FROM proof_reviewers WHERE proof_id = $1', [proofId]);
  const approvers = rows.filter((r) => r.role === 'approver');
  const deciders = approvers.length ? approvers : rows.filter((r) => r.role === 'reviewer');
  let status = 'in_review';
  if (deciders.some((d) => d.decision === 'changes_required')) status = 'changes_required';
  else if (deciders.length && deciders.every((d) => d.decision)) {
    status = deciders.every((d) => d.decision === 'approved') ? 'approved' : 'approved_with_changes';
  }
  await q("UPDATE proofs SET status = $1, updated_at = now() WHERE id = $2 AND status NOT IN ('processing','failed')", [status, proofId]);
  return status;
}

const reviewerSchema = z.array(z.object({ userId: z.number().int(), role: z.enum(['approver', 'reviewer', 'viewer']) })).max(100);

function badFiles(files: Express.Multer.File[] | undefined) {
  return !files || files.length === 0;
}

// ---------- create proofs (one per uploaded file) ----------
proofRoutes.post('/projects/:id/proofs', requireStaff, upload.array('files', 20), async (req, res) => {
  const files = req.files as Express.Multer.File[] | undefined;
  if (badFiles(files)) {
    return res.status(400).json({ error: `Upload at least one file. Accepted types: ${ACCEPTED_EXTENSIONS.join(', ')}` });
  }
  const projectId = Number(req.params.id);
  const project = await one('SELECT id FROM projects WHERE id = $1', [projectId]);
  if (!project) return res.status(404).json({ error: 'Project not found' });

  let reviewers: z.infer<typeof reviewerSchema> = [];
  try {
    reviewers = reviewerSchema.parse(JSON.parse(req.body.reviewers ?? '[]'));
  } catch {
    return res.status(400).json({ error: 'Invalid reviewers' });
  }
  const due = req.body.due_date ? String(req.body.due_date) : null;
  const created: number[] = [];

  for (const f of files!) {
    const type = detectType(f.originalname)!;
    const title = files!.length === 1 && req.body.title ? String(req.body.title).slice(0, 200) : path.parse(f.originalname).name;
    const client = await pool.connect();
    let proofId: number, versionId: number;
    try {
      await client.query('BEGIN');
      proofId = (
        await client.query("INSERT INTO proofs (project_id, title, owner_id, status, due_date) VALUES ($1,$2,$3,'processing',$4) RETURNING id", [
          projectId,
          title,
          req.user!.id,
          due,
        ])
      ).rows[0].id;
      const dir = versionDir(proofId, 1);
      await fs.mkdir(dir, { recursive: true });
      const original = path.join(dir, `original${path.extname(f.originalname).toLowerCase()}`);
      await fs.rename(f.path, original);
      versionId = (
        await client.query(
          'INSERT INTO proof_versions (proof_id, number, original_name, file_type, original_path, created_by) VALUES ($1,1,$2,$3,$4,$5) RETURNING id',
          [proofId, f.originalname, type, original, req.user!.id],
        )
      ).rows[0].id;
      for (const r of reviewers) {
        await client.query('INSERT INTO proof_reviewers (proof_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [proofId, r.userId, r.role]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    await logActivity(proofId, req.user!.id, 'created proof', f.originalname);
    created.push(proofId);
    void processVersion(versionId);
  }
  res.json({ proofIds: created });
});

// ---------- upload a new version ----------
proofRoutes.post('/proofs/:id/versions', requireStaff, upload.single('file'), async (req, res) => {
  const proofId = Number(req.params.id);
  if (!req.file) return res.status(400).json({ error: `Choose a file. Accepted types: ${ACCEPTED_EXTENSIONS.join(', ')}` });
  if (!(await canManage(req.user!, proofId))) {
    await fs.rm(req.file.path, { force: true });
    return res.status(403).json({ error: 'Only the proof owner can upload new versions' });
  }
  const last = await one<{ n: number }>('SELECT coalesce(max(number),0)::int AS n FROM proof_versions WHERE proof_id = $1', [proofId]);
  const number = (last?.n ?? 0) + 1;
  const dir = versionDir(proofId, number);
  await fs.mkdir(dir, { recursive: true });
  const original = path.join(dir, `original${path.extname(req.file.originalname).toLowerCase()}`);
  await fs.rename(req.file.path, original);
  const v = await one<{ id: number }>(
    'INSERT INTO proof_versions (proof_id, number, original_name, file_type, original_path, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
    [proofId, number, req.file.originalname, detectType(req.file.originalname), original, req.user!.id],
  );
  // A new version restarts the review: decisions are cleared and the proof is unlocked.
  await q('UPDATE proof_reviewers SET decision = NULL, decision_note = NULL, decided_at = NULL WHERE proof_id = $1', [proofId]);
  await q("UPDATE proofs SET status = 'processing', locked = FALSE, updated_at = now() WHERE id = $1", [proofId]);
  await logActivity(proofId, req.user!.id, 'uploaded version', `v${number}: ${req.file.originalname}`);
  void processVersion(v!.id);
  res.json({ versionId: v!.id, number });
});

// ---------- proof details ----------
proofRoutes.get('/proofs/:id', requireUser, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canView(req.user!, proofId))) return res.status(404).json({ error: 'Proof not found' });
  const proof = await one(
    `SELECT p.*, pj.name AS project_name, u.name AS owner_name
       FROM proofs p JOIN projects pj ON pj.id = p.project_id JOIN users u ON u.id = p.owner_id WHERE p.id = $1`,
    [proofId],
  );
  const versions = await q(
    `SELECT v.id, v.number, v.original_name, v.file_type, v.page_count, v.pages, v.status, v.error, v.created_at, u.name AS created_by_name
       FROM proof_versions v JOIN users u ON u.id = v.created_by WHERE v.proof_id = $1 ORDER BY v.number`,
    [proofId],
  );
  const reviewers = await q(
    `SELECT r.user_id, r.role, r.decision, r.decision_note, r.decided_at, u.name, u.email, u.role = 'guest' AS external
       FROM proof_reviewers r JOIN users u ON u.id = r.user_id WHERE r.proof_id = $1
      ORDER BY CASE r.role WHEN 'approver' THEN 0 WHEN 'reviewer' THEN 1 ELSE 2 END, u.name`,
    [proofId],
  );
  res.json({
    proof,
    versions,
    reviewers,
    me: {
      canManage: await canManage(req.user!, proofId),
      reviewRole: await reviewRole(req.user!.id, proofId),
      canDownload: (proof as any).allow_download || (await canManage(req.user!, proofId)),
    },
  });
});

proofRoutes.patch('/proofs/:id', requireStaff, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canManage(req.user!, proofId))) return res.status(403).json({ error: 'Only the proof owner can change it' });
  const body = z
    .object({
      title: z.string().trim().min(1).max(200).optional(),
      due_date: z.string().nullable().optional(),
      allow_download: z.boolean().optional(),
      locked: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Invalid changes' });
  const d = body.data;
  if (d.title !== undefined) await q('UPDATE proofs SET title = $1 WHERE id = $2', [d.title, proofId]);
  if (d.due_date !== undefined) await q('UPDATE proofs SET due_date = $1 WHERE id = $2', [d.due_date || null, proofId]);
  if (d.allow_download !== undefined) await q('UPDATE proofs SET allow_download = $1 WHERE id = $2', [d.allow_download, proofId]);
  if (d.locked !== undefined) {
    await q('UPDATE proofs SET locked = $1 WHERE id = $2', [d.locked, proofId]);
    await logActivity(proofId, req.user!.id, d.locked ? 'locked proof' : 'unlocked proof');
  }
  await q('UPDATE proofs SET updated_at = now() WHERE id = $1', [proofId]);
  res.json({ ok: true });
});

proofRoutes.delete('/proofs/:id', requireStaff, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canManage(req.user!, proofId))) return res.status(403).json({ error: 'Only the proof owner can delete it' });
  await q('DELETE FROM proofs WHERE id = $1', [proofId]);
  await fs.rm(path.join(config.storageDir, 'proofs', String(proofId)), { recursive: true, force: true });
  console.log(`Proof ${proofId} deleted by user ${req.user!.id}`);
  res.json({ ok: true });
});

// ---------- reviewers ----------
proofRoutes.put('/proofs/:id/reviewers', requireStaff, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canManage(req.user!, proofId))) return res.status(403).json({ error: 'Only the proof owner can change reviewers' });
  const parsed = reviewerSchema.safeParse(req.body.reviewers);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid reviewers' });
  const before = await q<{ user_id: number }>(
    "SELECT r.user_id FROM proof_reviewers r JOIN users u ON u.id = r.user_id WHERE r.proof_id = $1 AND u.role <> 'guest'",
    [proofId],
  );
  const keep = new Set(parsed.data.map((r) => r.userId));
  for (const b of before) if (!keep.has(b.user_id)) await q('DELETE FROM proof_reviewers WHERE proof_id = $1 AND user_id = $2', [proofId, b.user_id]);
  for (const r of parsed.data) {
    await q(
      `INSERT INTO proof_reviewers (proof_id, user_id, role) VALUES ($1,$2,$3)
       ON CONFLICT (proof_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [proofId, r.userId, r.role],
    );
  }
  const added = parsed.data.filter((r) => !before.some((b) => b.user_id === r.userId));
  if (added.length) {
    const proof = await one<{ title: string }>('SELECT title FROM proofs WHERE id = $1', [proofId]);
    const people = await q<{ email: string }>('SELECT email FROM users WHERE id = ANY($1)', [added.map((a) => a.userId)]);
    for (const p of people) {
      await sendEmail(p.email, `Review requested: ${proof?.title}`, `${req.user!.name} added you to "${proof?.title}".\n\nOpen it: ${config.publicUrl}/proofs/${proofId}`);
    }
  }
  await logActivity(proofId, req.user!.id, 'updated reviewers', `${parsed.data.length} people`);
  await recomputeStatus(proofId);
  res.json({ ok: true });
});

// ---------- decisions ----------
proofRoutes.post('/proofs/:id/decision', requireUser, async (req, res) => {
  const proofId = Number(req.params.id);
  const body = z
    .object({ decision: z.enum(['approved', 'approved_with_changes', 'changes_required']), note: z.string().max(2000).default('') })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Choose a decision' });
  if (body.data.decision !== 'approved' && !body.data.note.trim()) {
    return res.status(400).json({ error: 'Please add a note explaining the changes needed' });
  }
  const role = await reviewRole(req.user!.id, proofId);
  if (role !== 'approver' && role !== 'reviewer') return res.status(403).json({ error: 'You are not a reviewer on this proof' });
  const proof = await one<{ locked: boolean; status: string; title: string; owner_email: string }>(
    'SELECT p.locked, p.status, p.title, u.email AS owner_email FROM proofs p JOIN users u ON u.id = p.owner_id WHERE p.id = $1',
    [proofId],
  );
  if (proof?.locked) return res.status(400).json({ error: 'This proof is locked' });
  if (proof?.status === 'processing') return res.status(400).json({ error: 'Please wait until the file has finished processing' });

  await q('UPDATE proof_reviewers SET decision = $1, decision_note = $2, decided_at = now() WHERE proof_id = $3 AND user_id = $4', [
    body.data.decision,
    body.data.note,
    proofId,
    req.user!.id,
  ]);
  const label = { approved: 'Approved', approved_with_changes: 'Approved with changes', changes_required: 'Changes required' }[body.data.decision];
  await logActivity(proofId, req.user!.id, 'decision', label + (body.data.note ? `: ${body.data.note}` : ''));
  const status = await recomputeStatus(proofId);
  await sendEmail(
    proof!.owner_email,
    `${label}: ${proof!.title}`,
    `${req.user!.name} decided: ${label}.\n${body.data.note}\n\nOverall status: ${status.replace(/_/g, ' ')}\n${config.publicUrl}/proofs/${proofId}`,
  );
  res.json({ status });
});

// ---------- activity ----------
proofRoutes.get('/proofs/:id/activity', requireUser, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canView(req.user!, proofId))) return res.status(404).json({ error: 'Proof not found' });
  const rows = await q(
    `SELECT a.id, a.action, a.detail, a.created_at, u.name AS user_name
       FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.proof_id = $1 ORDER BY a.created_at DESC LIMIT 500`,
    [proofId],
  );
  res.json({ activity: rows });
});

// ---------- files (always permission-checked) ----------
async function versionFor(req: any, res: any) {
  const v = await one<{ id: number; proof_id: number; number: number; original_path: string; original_name: string; page_count: number }>(
    'SELECT id, proof_id, number, original_path, original_name, page_count FROM proof_versions WHERE id = $1',
    [req.params.vid],
  );
  if (!v || !(await canView(req.user, v.proof_id))) {
    res.status(404).json({ error: 'Not found' });
    return null;
  }
  return v;
}

proofRoutes.get('/versions/:vid/pages/:n', requireUser, async (req, res) => {
  const v = await versionFor(req, res);
  if (!v) return;
  const n = Number(req.params.n);
  if (!Number.isInteger(n) || n < 1 || n > v.page_count) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(path.join(versionDir(v.proof_id, v.number), 'pages', `${n}.png`));
});

proofRoutes.get('/versions/:vid/thumb', requireUser, async (req, res) => {
  const v = await versionFor(req, res);
  if (!v) return;
  const file = path.join(versionDir(v.proof_id, v.number), 'thumb.jpg');
  try {
    await fs.access(file);
  } catch {
    return res.status(404).end();
  }
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(file);
});

proofRoutes.get('/versions/:vid/original', requireUser, async (req, res) => {
  const v = await versionFor(req, res);
  if (!v) return;
  const p = await one<{ allow_download: boolean }>('SELECT allow_download FROM proofs WHERE id = $1', [v.proof_id]);
  if (!p?.allow_download && !(await canManage(req.user!, v.proof_id))) return res.status(403).json({ error: 'Downloads are turned off for this proof' });
  await logActivity(v.proof_id, req.user!.id, 'downloaded', `v${v.number}`);
  res.download(v.original_path, v.original_name);
});

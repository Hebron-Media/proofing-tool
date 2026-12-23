import { Router } from 'express';
import { z } from 'zod';
import { q, one, logActivity } from '../db.js';
import { requireUser, canView, canManage, reviewRole } from '../auth.js';
import { sendEmail } from '../notify.js';
import { config } from '../config.js';

export const commentRoutes = Router();

const point = z.object({ x: z.number().min(-0.1).max(1.1), y: z.number().min(-0.1).max(1.1) });
// All shapes use page-relative coordinates (0..1), so they line up at any zoom or screen size.
const shapeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pin'), x: z.number(), y: z.number() }),
  z.object({ type: z.literal('rect'), x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  z.object({ type: z.literal('arrow'), from: point, to: point }),
  z.object({ type: z.literal('draw'), points: z.array(point).min(2).max(2000) }),
]);

commentRoutes.get('/proofs/:id/comments', requireUser, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canView(req.user!, proofId))) return res.status(404).json({ error: 'Proof not found' });
  const versionId = Number(req.query.version);
  const comments = await q(
    `SELECT c.id, c.version_id, c.parent_id, c.body, c.page, c.shape, c.pin_number, c.color, c.resolved, c.created_at,
            c.author_id, u.name AS author_name, u.role = 'guest' AS author_external
       FROM comments c JOIN users u ON u.id = c.author_id
      WHERE c.proof_id = $1 AND ($2::int IS NULL OR c.version_id = $2)
      ORDER BY c.created_at`,
    [proofId, Number.isFinite(versionId) ? versionId : null],
  );
  res.json({ comments });
});

commentRoutes.post('/proofs/:id/comments', requireUser, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canView(req.user!, proofId))) return res.status(404).json({ error: 'Proof not found' });
  const proof = await one<{ locked: boolean; owner_id: number; title: string }>('SELECT locked, owner_id, title FROM proofs WHERE id = $1', [proofId]);
  if (proof?.locked) return res.status(400).json({ error: 'This proof is locked. No new comments can be added.' });

  // Viewers can only look. Staff who are not listed as reviewers may still comment (internal tool).
  const role = await reviewRole(req.user!.id, proofId);
  if (role === 'viewer' || (req.user!.role === 'guest' && !role)) return res.status(403).json({ error: 'You have view-only access' });

  const body = z
    .object({
      versionId: z.number().int(),
      parentId: z.number().int().optional(),
      body: z.string().trim().min(1).max(5000),
      page: z.number().int().min(1).default(1),
      shape: shapeSchema.optional(),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#e5484d'),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Comment text is required' });
  const d = body.data;

  const version = await one('SELECT id FROM proof_versions WHERE id = $1 AND proof_id = $2', [d.versionId, proofId]);
  if (!version) return res.status(400).json({ error: 'Unknown version' });

  let page = d.page;
  let pin: number | null = null;
  let parentAuthor: number | null = null;
  if (d.parentId) {
    const parent = await one<{ page: number; author_id: number }>(
      'SELECT page, author_id FROM comments WHERE id = $1 AND version_id = $2 AND parent_id IS NULL',
      [d.parentId, d.versionId],
    );
    if (!parent) return res.status(400).json({ error: 'The comment you are replying to no longer exists' });
    page = parent.page;
    parentAuthor = parent.author_id;
  } else {
    const n = await one<{ n: number }>('SELECT coalesce(max(pin_number),0)::int AS n FROM comments WHERE version_id = $1', [d.versionId]);
    pin = (n?.n ?? 0) + 1;
  }

  const comment = await one(
    `INSERT INTO comments (proof_id, version_id, parent_id, author_id, body, page, shape, pin_number, color)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [proofId, d.versionId, d.parentId ?? null, req.user!.id, d.body, page, d.parentId ? null : d.shape ? JSON.stringify(d.shape) : null, pin, d.color],
  );
  await q('UPDATE proofs SET updated_at = now() WHERE id = $1', [proofId]);
  await logActivity(proofId, req.user!.id, d.parentId ? 'replied' : 'commented', d.body.slice(0, 140));

  // Notify the owner of new comments, and the original author of replies (never yourself).
  const notifyIds = new Set<number>([proof!.owner_id]);
  if (parentAuthor) notifyIds.add(parentAuthor);
  notifyIds.delete(req.user!.id);
  if (notifyIds.size) {
    const people = await q<{ email: string }>("SELECT email FROM users WHERE id = ANY($1) AND role <> 'guest' AND active", [[...notifyIds]]);
    for (const p of people) {
      await sendEmail(
        p.email,
        `New ${d.parentId ? 'reply' : 'comment'} on ${proof!.title}`,
        `${req.user!.name}: ${d.body}\n\n${config.publicUrl}/proofs/${proofId}`,
      );
    }
  }
  res.json({ comment });
});

commentRoutes.patch('/comments/:id', requireUser, async (req, res) => {
  const c = await one<{ id: number; proof_id: number; author_id: number; parent_id: number | null }>(
    'SELECT id, proof_id, author_id, parent_id FROM comments WHERE id = $1',
    [req.params.id],
  );
  if (!c || !(await canView(req.user!, c.proof_id))) return res.status(404).json({ error: 'Comment not found' });
  const body = z.object({ resolved: z.boolean().optional(), body: z.string().trim().min(1).max(5000).optional() }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Invalid change' });
  const isAuthor = c.author_id === req.user!.id;
  const manager = await canManage(req.user!, c.proof_id);

  if (body.data.body !== undefined) {
    if (!isAuthor) return res.status(403).json({ error: 'You can only edit your own comments' });
    await q('UPDATE comments SET body = $1 WHERE id = $2', [body.data.body, c.id]);
  }
  if (body.data.resolved !== undefined) {
    if (!isAuthor && !manager) return res.status(403).json({ error: 'Only the proof owner or the comment author can resolve it' });
    await q('UPDATE comments SET resolved = $1 WHERE id = $2', [body.data.resolved, c.id]);
    await logActivity(c.proof_id, req.user!.id, body.data.resolved ? 'resolved comment' : 'reopened comment', `#${c.id}`);
  }
  res.json({ ok: true });
});

commentRoutes.delete('/comments/:id', requireUser, async (req, res) => {
  const c = await one<{ id: number; proof_id: number; author_id: number }>('SELECT id, proof_id, author_id FROM comments WHERE id = $1', [req.params.id]);
  if (!c || !(await canView(req.user!, c.proof_id))) return res.status(404).json({ error: 'Comment not found' });
  if (c.author_id !== req.user!.id && req.user!.role !== 'admin') return res.status(403).json({ error: 'You can only delete your own comments' });
  await q('DELETE FROM comments WHERE id = $1', [c.id]);
  await logActivity(c.proof_id, req.user!.id, 'deleted comment', `#${c.id}`);
  res.json({ ok: true });
});

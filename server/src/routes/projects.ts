import { Router } from 'express';
import { z } from 'zod';
import { q, one } from '../db.js';
import { requireStaff, requireUser } from '../auth.js';

export const projectRoutes = Router();

projectRoutes.get('/projects', requireStaff, async (req, res) => {
  const archived = req.query.archived === 'true';
  const projects = await q(
    `SELECT p.id, p.name, p.client, p.description, p.archived, p.created_at,
            u.name AS created_by_name,
            count(pr.id)::int AS proof_count,
            count(pr.id) FILTER (WHERE pr.status IN ('in_review','changes_required'))::int AS open_count,
            max(pr.updated_at) AS last_activity
       FROM projects p
       JOIN users u ON u.id = p.created_by
       LEFT JOIN proofs pr ON pr.project_id = p.id
      WHERE p.archived = $1
      GROUP BY p.id, u.name
      ORDER BY coalesce(max(pr.updated_at), p.created_at) DESC`,
    [archived],
  );
  res.json({ projects });
});

projectRoutes.post('/projects', requireStaff, async (req, res) => {
  const body = z
    .object({ name: z.string().trim().min(1).max(120), client: z.string().max(120).default(''), description: z.string().max(2000).default('') })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Project name is required' });
  const project = await one('INSERT INTO projects (name, client, description, created_by) VALUES ($1,$2,$3,$4) RETURNING *', [
    body.data.name,
    body.data.client,
    body.data.description,
    req.user!.id,
  ]);
  res.json({ project });
});

projectRoutes.patch('/projects/:id', requireStaff, async (req, res) => {
  const body = z
    .object({ name: z.string().trim().min(1).max(120).optional(), client: z.string().max(120).optional(), description: z.string().max(2000).optional(), archived: z.boolean().optional() })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Invalid changes' });
  const p = await one<{ created_by: number }>('SELECT created_by FROM projects WHERE id = $1', [req.params.id]);
  if (!p) return res.status(404).json({ error: 'Project not found' });
  if (req.user!.role !== 'admin' && p.created_by !== req.user!.id) return res.status(403).json({ error: 'Only the project creator or an admin can edit it' });
  const d = body.data;
  await q(
    `UPDATE projects SET name = coalesce($1,name), client = coalesce($2,client), description = coalesce($3,description), archived = coalesce($4,archived) WHERE id = $5`,
    [d.name ?? null, d.client ?? null, d.description ?? null, d.archived ?? null, req.params.id],
  );
  res.json({ ok: true });
});

const PROOF_LIST_SQL = `
  SELECT pr.id, pr.title, pr.status, pr.due_date, pr.updated_at, pr.created_at, pr.locked,
         pr.project_id, pj.name AS project_name,
         ou.name AS owner_name,
         v.id AS version_id, v.number AS version_number, v.status AS version_status, v.file_type,
         (SELECT count(*)::int FROM comments c WHERE c.version_id = v.id AND c.parent_id IS NULL AND NOT c.resolved) AS open_comments,
         (SELECT count(*)::int FROM proof_reviewers r WHERE r.proof_id = pr.id AND r.role <> 'viewer') AS reviewer_count,
         (SELECT count(*)::int FROM proof_reviewers r WHERE r.proof_id = pr.id AND r.decision IS NOT NULL) AS decided_count
    FROM proofs pr
    JOIN projects pj ON pj.id = pr.project_id
    JOIN users ou ON ou.id = pr.owner_id
    LEFT JOIN LATERAL (SELECT * FROM proof_versions pv WHERE pv.proof_id = pr.id ORDER BY number DESC LIMIT 1) v ON TRUE`;

projectRoutes.get('/projects/:id', requireStaff, async (req, res) => {
  const project = await one('SELECT p.*, u.name AS created_by_name FROM projects p JOIN users u ON u.id = p.created_by WHERE p.id = $1', [req.params.id]);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  const proofs = await q(`${PROOF_LIST_SQL} WHERE pr.project_id = $1 ORDER BY pr.updated_at DESC`, [req.params.id]);
  res.json({ project, proofs });
});

/** Dashboard: what is waiting on me, and the status of proofs I own. */
projectRoutes.get('/dashboard', requireUser, async (req, res) => {
  const uid = req.user!.id;
  const pending = await q(
    `${PROOF_LIST_SQL}
     JOIN proof_reviewers me ON me.proof_id = pr.id AND me.user_id = $1
     WHERE me.role IN ('approver','reviewer') AND me.decision IS NULL
       AND pr.status IN ('in_review','changes_required') AND NOT pr.locked
     ORDER BY pr.due_date NULLS LAST, pr.updated_at DESC`,
    [uid],
  );
  const mine =
    req.user!.role === 'guest'
      ? []
      : await q(`${PROOF_LIST_SQL} WHERE pr.owner_id = $1 ORDER BY pr.updated_at DESC LIMIT 50`, [uid]);
  const shared =
    req.user!.role === 'guest'
      ? await q(`${PROOF_LIST_SQL} JOIN proof_reviewers me ON me.proof_id = pr.id AND me.user_id = $1 ORDER BY pr.updated_at DESC`, [uid])
      : [];
  res.json({ pending, mine, shared });
});

projectRoutes.get('/search', requireStaff, async (req, res) => {
  const text = String(req.query.q ?? '').trim();
  const status = String(req.query.status ?? '');
  const params: unknown[] = [`%${text}%`];
  let where = 'WHERE (pr.title ILIKE $1 OR pj.name ILIKE $1)';
  if (status) {
    params.push(status);
    where += ` AND pr.status = $${params.length}`;
  }
  const proofs = await q(`${PROOF_LIST_SQL} ${where} ORDER BY pr.updated_at DESC LIMIT 100`, params);
  res.json({ proofs });
});

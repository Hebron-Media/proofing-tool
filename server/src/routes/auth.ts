import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { one, q, logActivity } from '../db.js';
import { setSession, clearSession, requireUser, requireStaff, canManage, User } from '../auth.js';
import { config } from '../config.js';
import { sendEmail } from '../notify.js';

export const authRoutes = Router();

authRoutes.post('/auth/login', async (req, res) => {
  const body = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Enter your email and password' });
  const row = await one<User & { password_hash: string | null }>(
    "SELECT id, email, name, role, password_hash FROM users WHERE email = $1 AND active AND role <> 'guest'",
    [body.data.email.toLowerCase()],
  );
  if (!row?.password_hash || !(await bcrypt.compare(body.data.password, row.password_hash))) {
    return res.status(401).json({ error: 'Email or password is incorrect' });
  }
  const { password_hash: _ignored, ...user } = row;
  setSession(req, res, user);
  res.json({ user });
});

authRoutes.post('/auth/logout', (_req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

authRoutes.get('/auth/me', (req, res) => {
  res.json({ user: req.user ?? null });
});

authRoutes.post('/auth/password', requireUser, async (req, res) => {
  const body = z.object({ current: z.string(), next: z.string().min(8) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  const row = await one<{ password_hash: string | null }>('SELECT password_hash FROM users WHERE id = $1', [req.user!.id]);
  if (!row?.password_hash || !(await bcrypt.compare(body.data.current, row.password_hash))) {
    return res.status(400).json({ error: 'Current password is incorrect' });
  }
  await q('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(body.data.next, 10), req.user!.id]);
  res.json({ ok: true });
});

// ---------- External review links ----------

/** Create a secure link for someone outside the company. Owner/admin only (checked in handler). */
authRoutes.post('/proofs/:id/share', requireStaff, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canManage(req.user!, proofId))) return res.status(403).json({ error: 'Only the proof owner can share it' });
  const body = z
    .object({
      email: z.string().email(),
      role: z.enum(['approver', 'reviewer', 'viewer']),
      days: z.number().int().min(1).max(90).default(14),
      message: z.string().max(1000).optional(),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Enter a valid email address and role' });

  const staff = await one("SELECT id FROM users WHERE email = $1 AND role <> 'guest'", [body.data.email.toLowerCase()]);
  if (staff) return res.status(400).json({ error: 'This person has a company account. Add them as a reviewer instead.' });

  const token = crypto.randomBytes(24).toString('base64url');
  const expires = new Date(Date.now() + body.data.days * 24 * 3600 * 1000);
  await q('INSERT INTO share_links (token, proof_id, email, role, expires_at, created_by) VALUES ($1,$2,$3,$4,$5,$6)', [
    token,
    proofId,
    body.data.email.toLowerCase(),
    body.data.role,
    expires,
    req.user!.id,
  ]);
  const proof = await one<{ title: string }>('SELECT title FROM proofs WHERE id = $1', [proofId]);
  const url = `${config.publicUrl}/r/${token}`;
  await sendEmail(
    body.data.email,
    `Review requested: ${proof?.title}`,
    `${req.user!.name} has asked you to review "${proof?.title}".\n\n${body.data.message ?? ''}\n\nOpen the proof: ${url}\nThis link expires on ${expires.toDateString()}.`,
  );
  await logActivity(proofId, req.user!.id, 'shared', `${body.data.email} as ${body.data.role}`);
  res.json({ url, expires_at: expires });
});

authRoutes.get('/proofs/:id/share', requireStaff, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canManage(req.user!, proofId))) return res.json({ links: [] });
  const links = await q(
    'SELECT token, email, role, expires_at, revoked, created_at FROM share_links WHERE proof_id = $1 ORDER BY created_at DESC',
    [proofId],
  );
  res.json({ links: links.map((l: any) => ({ ...l, url: `${config.publicUrl}/r/${l.token}` })) });
});

authRoutes.delete('/proofs/:id/share/:token', requireStaff, async (req, res) => {
  const proofId = Number(req.params.id);
  if (!(await canManage(req.user!, proofId))) return res.status(403).json({ error: 'Not allowed' });
  const link = await one<{ email: string }>(
    'UPDATE share_links SET revoked = TRUE WHERE token = $1 AND proof_id = $2 RETURNING email',
    [req.params.token, proofId],
  );
  if (link) {
    // Remove the guest's access to this proof straight away.
    await q(
      "DELETE FROM proof_reviewers WHERE proof_id = $1 AND user_id IN (SELECT id FROM users WHERE email = $2 AND role = 'guest')",
      [proofId, link.email],
    );
    await logActivity(proofId, req.user!.id, 'share revoked', link.email);
  }
  res.json({ ok: true });
});

async function validLink(token: string) {
  return one<{ token: string; proof_id: number; email: string; role: string; expires_at: Date; title: string }>(
    `SELECT s.token, s.proof_id, s.email, s.role, s.expires_at, p.title
       FROM share_links s JOIN proofs p ON p.id = s.proof_id
      WHERE s.token = $1 AND NOT s.revoked AND s.expires_at > now()`,
    [token],
  );
}

authRoutes.get('/share/:token', async (req, res) => {
  const link = await validLink(req.params.token);
  if (!link) return res.status(404).json({ error: 'This review link has expired or was withdrawn.' });
  res.json({ title: link.title, email: link.email, role: link.role, proof_id: link.proof_id });
});

/** External reviewer enters their name once; we create a guest account limited to this proof. */
authRoutes.post('/share/:token/enter', async (req, res) => {
  const link = await validLink(req.params.token);
  if (!link) return res.status(404).json({ error: 'This review link has expired or was withdrawn.' });
  const body = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Please enter your name' });

  let guest = await one<User>("SELECT id, email, name, role FROM users WHERE email = $1 AND role = 'guest'", [link.email]);
  if (!guest) {
    guest = await one<User>("INSERT INTO users (email, name, role) VALUES ($1,$2,'guest') RETURNING id, email, name, role", [
      link.email,
      body.data.name,
    ]);
  } else {
    await q('UPDATE users SET name = $1, active = TRUE WHERE id = $2', [body.data.name, guest.id]);
    guest.name = body.data.name;
  }
  await q(
    `INSERT INTO proof_reviewers (proof_id, user_id, role) VALUES ($1,$2,$3)
     ON CONFLICT (proof_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [link.proof_id, guest!.id, link.role],
  );
  const daysLeft = Math.max(1, Math.ceil((new Date(link.expires_at).getTime() - Date.now()) / 86400000));
  setSession(req, res, guest!, Math.min(daysLeft, 30));
  await logActivity(link.proof_id, guest!.id, 'opened review link', link.email);
  res.json({ user: guest, proof_id: link.proof_id });
});

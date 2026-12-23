import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { q, one } from '../db.js';
import { requireAdmin, requireStaff } from '../auth.js';

export const adminRoutes = Router();

/** People who can be picked as reviewers (company staff only). */
adminRoutes.get('/users/directory', requireStaff, async (_req, res) => {
  const users = await q("SELECT id, name, email FROM users WHERE active AND role <> 'guest' ORDER BY name");
  res.json({ users });
});

adminRoutes.get('/admin/users', requireAdmin, async (_req, res) => {
  const users = await q('SELECT id, email, name, role, active, created_at FROM users ORDER BY role, name');
  res.json({ users });
});

adminRoutes.post('/admin/users', requireAdmin, async (req, res) => {
  const body = z
    .object({
      email: z.string().email(),
      name: z.string().trim().min(2),
      role: z.enum(['admin', 'member']),
      password: z.string().min(8),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Name, valid email and a password of 8+ characters are required' });
  const exists = await one('SELECT id, role FROM users WHERE email = $1', [body.data.email.toLowerCase()]);
  if (exists) return res.status(400).json({ error: 'A user with this email already exists' });
  const user = await one(
    'INSERT INTO users (email, name, role, password_hash) VALUES ($1,$2,$3,$4) RETURNING id, email, name, role, active',
    [body.data.email.toLowerCase(), body.data.name, body.data.role, await bcrypt.hash(body.data.password, 10)],
  );
  res.json({ user });
});

adminRoutes.patch('/admin/users/:id', requireAdmin, async (req, res) => {
  const body = z
    .object({
      name: z.string().trim().min(2).optional(),
      role: z.enum(['admin', 'member']).optional(),
      active: z.boolean().optional(),
      password: z.string().min(8).optional(),
    })
    .safeParse(req.body);
  if (!body.success) return res.status(400).json({ error: 'Invalid changes' });
  const id = Number(req.params.id);
  if (id === req.user!.id && (body.data.active === false || body.data.role === 'member')) {
    return res.status(400).json({ error: 'You cannot remove your own admin access' });
  }
  const d = body.data;
  if (d.name) await q('UPDATE users SET name = $1 WHERE id = $2', [d.name, id]);
  if (d.role) await q("UPDATE users SET role = $1 WHERE id = $2 AND role <> 'guest'", [d.role, id]);
  if (d.active !== undefined) await q('UPDATE users SET active = $1 WHERE id = $2', [d.active, id]);
  if (d.password) await q('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(d.password, 10), id]);
  res.json({ ok: true });
});

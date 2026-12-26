import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { one } from './db.js';

export type Role = 'admin' | 'member' | 'guest';
export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

const COOKIE = 'proof_session';

export function setSession(req: Request, res: Response, user: User, days = 7) {
  const token = jwt.sign({ uid: user.id }, config.jwtSecret, { expiresIn: `${days}d` });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // A "Secure" cookie is dropped by browsers on plain http, which makes sign-in silently fail.
    // So mark it Secure only when the request really came over HTTPS (directly or via the proxy's X-Forwarded-Proto).
    secure: config.secureCookies && req.secure,
    maxAge: days * 24 * 3600 * 1000,
  });
}

export function clearSession(res: Response) {
  res.clearCookie(COOKIE);
}

export async function loadUser(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (token) {
    try {
      const payload = jwt.verify(token, config.jwtSecret) as { uid: number };
      const user = await one<User>('SELECT id, email, name, role FROM users WHERE id = $1 AND active', [payload.uid]);
      if (user) req.user = user;
    } catch {
      /* invalid or expired token: treat as signed out */
    }
  }
  next();
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  next();
}

/** Staff only: admins and members, never external guests. */
export function requireStaff(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  if (req.user.role === 'guest') return res.status(403).json({ error: 'Not allowed for external reviewers' });
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admins only' });
  next();
}

/** Can this user see the proof? Staff see all proofs; guests only proofs shared with them. */
export async function canView(user: User, proofId: number): Promise<boolean> {
  const proof = await one('SELECT id FROM proofs WHERE id = $1', [proofId]);
  if (!proof) return false;
  if (user.role !== 'guest') return true;
  const r = await one('SELECT 1 FROM proof_reviewers WHERE proof_id = $1 AND user_id = $2', [proofId, user.id]);
  return !!r;
}

/** Can this user manage the proof (new versions, reviewers, sharing, delete)? */
export async function canManage(user: User, proofId: number): Promise<boolean> {
  if (user.role === 'admin') return true;
  if (user.role === 'guest') return false;
  const p = await one('SELECT 1 FROM proofs WHERE id = $1 AND owner_id = $2', [proofId, user.id]);
  return !!p;
}

/** The user's review role on a proof, if any. */
export async function reviewRole(userId: number, proofId: number): Promise<string | null> {
  const r = await one<{ role: string }>('SELECT role FROM proof_reviewers WHERE proof_id = $1 AND user_id = $2', [proofId, userId]);
  return r?.role ?? null;
}

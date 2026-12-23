import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl });

export async function q<T = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool.query(text, params);
  return res.rows as T[];
}

export async function one<T = any>(text: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await q<T>(text, params);
  return rows[0];
}

export async function migrate() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // schema.sql sits next to this file in src/, and is copied next to dist/ by the build
  const candidates = [path.join(here, 'schema.sql'), path.join(here, '..', 'src', 'schema.sql')];
  const file = candidates.find((f) => fs.existsSync(f));
  if (!file) throw new Error('schema.sql not found');
  await pool.query(fs.readFileSync(file, 'utf8'));

  const count = await one<{ n: string }>('SELECT count(*)::text AS n FROM users WHERE role <> $1', ['guest']);
  if (count && Number(count.n) === 0) {
    const hash = await bcrypt.hash(config.adminPassword, 10);
    await q('INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4)', [
      config.adminEmail.toLowerCase(),
      'Administrator',
      hash,
      'admin',
    ]);
    console.log(`Created first admin account: ${config.adminEmail}`);
  }
}

export async function logActivity(proofId: number, userId: number | null, action: string, detail = '') {
  await q('INSERT INTO activity (proof_id, user_id, action, detail) VALUES ($1,$2,$3,$4)', [proofId, userId, action, detail]);
}

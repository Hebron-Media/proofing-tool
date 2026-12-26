import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { migrate } from './db.js';
import { loadUser } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { adminRoutes } from './routes/admin.js';
import { projectRoutes } from './routes/projects.js';
import { proofRoutes } from './routes/proofs.js';
import { commentRoutes } from './routes/comments.js';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// Basic CSRF protection: state-changing API calls must come from this site.
// Behind a reverse proxy the Host header may be the internal address (e.g. 127.0.0.1:8080),
// so the browser's Origin is also accepted when it matches X-Forwarded-Host or PUBLIC_URL.
const publicHost = new URL(config.publicUrl).host;
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();
  let originHost = '';
  try {
    originHost = new URL(origin).host;
  } catch {
    return res.status(403).json({ error: 'Cross-site request blocked' });
  }
  const allowed = [req.get('host'), req.get('x-forwarded-host')?.split(',')[0]?.trim(), publicHost];
  if (!allowed.includes(originHost)) {
    console.warn(`Blocked request from origin ${origin}. If this is your own site, set PUBLIC_URL=${origin}`);
    return res.status(403).json({ error: 'Cross-site request blocked. Check that PUBLIC_URL matches the address in the browser.' });
  }
  next();
});

app.use('/api', loadUser);
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api', authRoutes, adminRoutes, projectRoutes, proofRoutes, commentRoutes);

app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `File is larger than ${config.maxUploadMb} MB` });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Serve the built web app (single-page app: unknown paths return index.html).
const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(process.env.WEB_DIST ?? path.join(here, '..', '..', 'web', 'dist'));
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

// Fail early with a clear message instead of failing on the first upload.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major! < 20 || (major === 20 && minor! < 19) || (major === 22 && minor! < 12)) {
  console.error(`Node.js ${process.versions.node} is too old. Use Node.js 22.12 or newer (or the Docker setup).`);
  process.exit(1);
}
for (const [bin, args, purpose] of [
  [config.sofficePath, ['--version'], 'Word conversion (install LibreOffice)'],
  [config.pdftoppmPath, ['-v'], 'PDF page rendering (install poppler-utils)'],
] as const) {
  try {
    execFileSync(bin, args, { stdio: 'ignore', timeout: 60_000 });
  } catch (err: any) {
    if (err?.code === 'ENOENT') console.error(`WARNING: "${bin}" was not found. It is needed for ${purpose}. Uploads of that type will fail.`);
  }
}

fs.mkdirSync(path.join(config.storageDir, 'tmp'), { recursive: true });
try {
  await migrate();
} catch (err: any) {
  console.error(`Could not connect to PostgreSQL at DATABASE_URL (${config.databaseUrl.replace(/:[^:@/]+@/, ':****@')}).`);
  console.error('This app needs PostgreSQL 14+ (MySQL is not supported). Error:', err?.message ?? err);
  process.exit(1);
}
app.listen(config.port, () => console.log(`Proofing tool running on ${config.publicUrl} (port ${config.port})`));

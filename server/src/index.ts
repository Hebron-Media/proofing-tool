import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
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

// Basic CSRF protection: state-changing API calls must come from this site (JSON or same-origin form).
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin && new URL(origin).host !== req.get('host')) return res.status(403).json({ error: 'Cross-site request blocked' });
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

fs.mkdirSync(path.join(config.storageDir, 'tmp'), { recursive: true });
await migrate();
app.listen(config.port, () => console.log(`Proofing tool running on ${config.publicUrl} (port ${config.port})`));

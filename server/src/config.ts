import path from 'node:path';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 8080),
  databaseUrl: env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/proofing',
  // Secret used to sign login cookies. MUST be set to a long random value in production.
  jwtSecret: env.JWT_SECRET ?? 'dev-only-secret-change-me',
  storageDir: path.resolve(env.STORAGE_DIR ?? './storage'),
  // Public base URL, used in share links and emails, e.g. https://proofing.company.com
  publicUrl: (env.PUBLIC_URL ?? 'http://localhost:8080').replace(/\/$/, ''),
  // Page render resolution for PDFs and Word files (dots per inch).
  renderDpi: Number(env.RENDER_DPI ?? 150),
  maxUploadMb: Number(env.MAX_UPLOAD_MB ?? 300),
  sofficePath: env.SOFFICE_PATH ?? 'soffice',
  pdftoppmPath: env.PDFTOPPM_PATH ?? 'pdftoppm',
  // First admin account, created on first start if no users exist.
  adminEmail: env.ADMIN_EMAIL ?? 'admin@example.com',
  adminPassword: env.ADMIN_PASSWORD ?? 'ChangeMe123!',
  smtp: env.SMTP_HOST
    ? {
        host: env.SMTP_HOST,
        port: Number(env.SMTP_PORT ?? 587),
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
        from: env.SMTP_FROM ?? 'Proofing <no-reply@example.com>',
      }
    : null,
  secureCookies: env.SECURE_COOKIES === 'true',
};

if (process.env.NODE_ENV === 'production' && config.jwtSecret === 'dev-only-secret-change-me') {
  throw new Error('JWT_SECRET must be set in production');
}

# Proofing Tool: Phase 1

An internal web app for reviewing, marking up and approving creative files.
Phase 1 supports **Word (.docx, .doc), PDF, JPG and PNG**. Video proofing is planned for phase 2.

## What it does

| Area | Phase 1 features |
| --- | --- |
| Projects | Create, search, archive projects; group proofs by client |
| Upload | Drag and drop up to 20 files at once; each becomes its own proof; upload progress |
| File handling | Word → PDF (LibreOffice) → page images; PDF → page images; JPG/PNG colour-corrected to sRGB. Every file type is marked up the same way |
| Versions | v1, v2, v3…; every version and its comments are kept; a new version restarts the review |
| Viewer | Zoom (fit, 10–600%), page thumbnails, page navigation, keyboard shortcuts (← → + −) |
| Markup | Pin, box, arrow and freehand pen in 4 colours; numbered markers linked to comments |
| Comments | Threads with replies, resolve/reopen, general comments, show/hide resolved, delete own |
| Review | Approvers, reviewers and viewers; Approve / Approve with changes / Changes required (note required); automatic overall status |
| External review | Secure per-person links with expiry; no account needed; access limited to one proof; revoke at any time |
| Control | Lock approved proofs, turn downloads on/off, full activity log per proof |
| Dashboard | "Waiting for my review" and "Proofs I own" |
| Admin | Add users, set role (admin/member), reset passwords, deactivate |
| Email | Review requests, new versions, comments, replies and decisions (when SMTP is set) |

## Run it on a server (recommended)

Requirements: a Linux server or VM with Docker and Docker Compose.

```bash
cp .env.example .env        # then edit .env
docker compose up -d --build
```

Open `PUBLIC_URL`, sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`, then add users under **Users**.
Put the app behind your company's HTTPS reverse proxy or load balancer (it listens on 127.0.0.1, port `APP_PORT`, default 3090). **Step-by-step VPS guide: [DEPLOY.md](DEPLOY.md).**

Data lives in two Docker volumes: `dbdata` (PostgreSQL) and `files` (uploaded files and rendered pages). Back up both.

## Run it for development

Requirements: Node.js 22, PostgreSQL 16, LibreOffice (`soffice`), Poppler (`pdftoppm`).

```bash
createdb proofing
cd server && npm install && npm run dev      # API on http://localhost:8080
cd web && npm install && npm run dev         # UI on http://localhost:5173 (proxies /api)
```

Default first login: `admin@example.com` / `ChangeMe123!` (set `ADMIN_EMAIL` and `ADMIN_PASSWORD` to change).

## How it is built

| Part | Technology |
| --- | --- |
| Web app | React 19 + TypeScript (Vite), Konva for markup |
| API | Node.js 22 + TypeScript, Express |
| Database | PostgreSQL 16 (schema in `server/src/schema.sql`, applied automatically on start) |
| File processing | LibreOffice (Word → PDF), Poppler `pdftoppm` (PDF → pages), Sharp (images, thumbnails) |
| Storage | Local disk / Docker volume (`STORAGE_DIR`) |

```
server/src/
  index.ts          app setup, security headers, static web app
  config.ts         all settings (environment variables)
  db.ts             database connection, schema, first admin
  auth.ts           sessions and permission checks
  convert.ts        Word/PDF/image → page images
  notify.ts         email
  routes/           auth + share links, admin, projects, proofs, comments
web/src/
  pages/            Login, Dashboard, Projects, Project, ProofViewer, Admin, GuestEntry
  components/       MarkupCanvas, ReviewerPicker, shared UI
```

Markup is stored in page-relative coordinates (0–1), so it lines up at any zoom level or screen size.

## Security notes

- Every file and page request is permission-checked; files are never public URLs.
- Passwords are hashed with bcrypt; sessions are signed, HTTP-only cookies.
- External reviewers can only see proofs shared with them; revoking a link removes access immediately.
- Cross-site POST requests are blocked; basic security headers are set.
- Before go-live: set strong `JWT_SECRET` and `DB_PASSWORD`, serve over HTTPS with `SECURE_COOKIES=true`, and have IT security review the setup.

## Next steps (phase 2)

- Video proofing with time-coded comments (ffmpeg)
- Company single sign-on (Azure AD / Okta) instead of passwords
- Multi-stage workflows and workflow templates
- Side-by-side and overlay version compare
- Live comment updates (WebSocket); comment summary PDF export
- S3-compatible storage for large deployments

-- Proofing tool schema (phase 1). Safe to run repeatedly.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT,                       -- NULL for external guests
  role          TEXT NOT NULL CHECK (role IN ('admin','member','guest')),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS projects (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  client      TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  archived    BOOLEAN NOT NULL DEFAULT FALSE,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS proofs (
  id             SERIAL PRIMARY KEY,
  project_id     INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  owner_id       INTEGER NOT NULL REFERENCES users(id),
  status         TEXT NOT NULL DEFAULT 'in_review'
                 CHECK (status IN ('processing','in_review','changes_required','approved','approved_with_changes','failed')),
  due_date       DATE,
  allow_download BOOLEAN NOT NULL DEFAULT TRUE,
  locked         BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS proof_versions (
  id             SERIAL PRIMARY KEY,
  proof_id       INTEGER NOT NULL REFERENCES proofs(id) ON DELETE CASCADE,
  number         INTEGER NOT NULL,
  original_name  TEXT NOT NULL,
  file_type      TEXT NOT NULL CHECK (file_type IN ('pdf','word','image')),
  original_path  TEXT NOT NULL,
  page_count     INTEGER NOT NULL DEFAULT 0,
  pages          JSONB NOT NULL DEFAULT '[]',  -- [{w,h}] of each rendered page
  status         TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','ready','failed')),
  error          TEXT,
  created_by     INTEGER NOT NULL REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (proof_id, number)
);

CREATE TABLE IF NOT EXISTS proof_reviewers (
  proof_id      INTEGER NOT NULL REFERENCES proofs(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  role          TEXT NOT NULL CHECK (role IN ('approver','reviewer','viewer')),
  decision      TEXT CHECK (decision IN ('approved','approved_with_changes','changes_required')),
  decision_note TEXT,
  decided_at    TIMESTAMPTZ,
  PRIMARY KEY (proof_id, user_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id          SERIAL PRIMARY KEY,
  proof_id    INTEGER NOT NULL REFERENCES proofs(id) ON DELETE CASCADE,
  version_id  INTEGER NOT NULL REFERENCES proof_versions(id) ON DELETE CASCADE,
  parent_id   INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  author_id   INTEGER NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  page        INTEGER NOT NULL DEFAULT 1,
  shape       JSONB,            -- markup in page-relative 0..1 coordinates
  pin_number  INTEGER,          -- numbering of top-level comments per version
  color       TEXT NOT NULL DEFAULT '#e5484d',
  resolved    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_version_idx ON comments(version_id);

CREATE TABLE IF NOT EXISTS share_links (
  token       TEXT PRIMARY KEY,
  proof_id    INTEGER NOT NULL REFERENCES proofs(id) ON DELETE CASCADE,
  email       TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('approver','reviewer','viewer')),
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked     BOOLEAN NOT NULL DEFAULT FALSE,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity (
  id         SERIAL PRIMARY KEY,
  proof_id   INTEGER NOT NULL REFERENCES proofs(id) ON DELETE CASCADE,
  user_id    INTEGER REFERENCES users(id),
  action     TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_proof_idx ON activity(proof_id);

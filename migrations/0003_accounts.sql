-- Accounts (ADR-042, docs/DECISIONS.md): users, sessions, per-user documents and themes.
-- Everything that exists before this migration belongs to the author ('author', admin).
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'student')),
  password_hash TEXT,
  salt TEXT,
  iterations INTEGER,
  created_at TEXT NOT NULL,
  disabled_at TEXT
);

-- The author has no password yet: scripts/set-password.ts sets it (docs/DEPLOY.md).
INSERT INTO users (id, login, display_name, role, created_at) VALUES
  ('author', 'author', 'Автор', 'admin', '2026-12-10T00:00:00.000Z');

-- The cookie holds a random token; only its SHA-256 is stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX sessions_user ON sessions (user_id);

-- Failed logins per (login, ip) in the current window: a guard against guessing passwords.
CREATE TABLE login_failures (
  login TEXT NOT NULL,
  ip TEXT NOT NULL,
  count INTEGER NOT NULL,
  window_start TEXT NOT NULL,
  PRIMARY KEY (login, ip)
);

ALTER TABLE documents ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'author';
ALTER TABLE documents ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
  CHECK (visibility IN ('private', 'shared'));
ALTER TABLE themes ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'author';

CREATE INDEX documents_owner ON documents (owner_id, deleted_at, updated_at);
CREATE INDEX themes_owner ON themes (owner_id, deleted_at);

-- The example cards are open to everybody.
UPDATE documents SET visibility = 'shared'
  WHERE id IN ('example-ne555-flasher', 'example-branches-node', 'example-attiny85');

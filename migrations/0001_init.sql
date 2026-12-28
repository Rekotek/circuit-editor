-- Stage 3: themes and documents (SPEC §2.1, §6). Timestamps are ISO-8601 UTC strings.
CREATE TABLE themes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  theme_id TEXT REFERENCES themes (id),
  sheet_format TEXT NOT NULL,
  orientation TEXT NOT NULL,
  lang TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL,
  body TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX documents_live ON documents (deleted_at, updated_at);

INSERT INTO themes (id, name, sort, updated_at) VALUES
  ('theme-basics', 'Основы', 1, '2026-11-22T00:00:00.000Z'),
  ('theme-transistors', 'Транзисторы', 2, '2026-11-22T00:00:00.000Z'),
  ('theme-timers', 'Таймеры', 3, '2026-11-22T00:00:00.000Z'),
  ('theme-logic', 'Логика', 4, '2026-11-22T00:00:00.000Z'),
  ('theme-mcu', 'Микроконтроллеры', 5, '2026-11-22T00:00:00.000Z');

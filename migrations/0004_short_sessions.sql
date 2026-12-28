-- Short sessions (ADR-047, docs/DECISIONS.md): a login on somebody else's computer. Such a
-- session ends 12 hours after the login and is never extended.
ALTER TABLE sessions ADD COLUMN short INTEGER NOT NULL DEFAULT 0;

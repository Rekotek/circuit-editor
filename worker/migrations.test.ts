import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDb, type TestDb } from './test-env.ts';

describe('D1 migrations', () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await testDb();
  });
  afterAll(() => t.dispose());

  it('a clean database has the five starting themes in order (SPEC §2.1)', async () => {
    const rows = await t.db
      .prepare('SELECT name FROM themes WHERE deleted_at IS NULL ORDER BY sort')
      .all<{ name: string }>();
    expect(rows.results.map((r) => r.name)).toEqual([
      'Основы',
      'Транзисторы',
      'Таймеры',
      'Логика',
      'Микроконтроллеры',
    ]);
  });

  it('documents is empty and takes a row with every column of the stage brief', async () => {
    const count = await t.db.prepare('SELECT COUNT(*) AS n FROM documents').first<{ n: number }>();
    expect(count?.n).toBe(0);
    await t.db
      .prepare(
        `INSERT INTO documents (id, title, subtitle, theme_id, sheet_format, orientation, lang,
           created_at, updated_at, revision, body, deleted_at)
         VALUES ('d1', 'T', '', 'theme-basics', 'A5', 'landscape', 'ru', 'c', 'u', 1, '{}', NULL)`,
      )
      .run();
    const row = await t.db.prepare('SELECT * FROM documents').first();
    expect(row).toMatchObject({ id: 'd1', theme_id: 'theme-basics', revision: 1, body: '{}' });
  });

  it('a session is an ordinary one unless made short (0004, ADR-047)', async () => {
    await t.db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
         VALUES ('h1', 'author', 'c', 'e')`,
      )
      .run();
    const row = await t.db.prepare("SELECT short FROM sessions WHERE token_hash = 'h1'").first();
    expect(row).toEqual({ short: 0 });
    await t.db.prepare("DELETE FROM sessions WHERE token_hash = 'h1'").run();
  });
});

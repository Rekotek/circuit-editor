import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLES } from '../src/examples/index.ts';
import { validDocument } from '../src/storage/contract.ts';
import { AUTHOR_ID } from './auth.ts';
import { getDocument, listDocuments } from './documents.ts';
import { testDb, type TestDb } from './test-env.ts';

let env: TestDb;
const AUTHOR = { id: AUTHOR_ID, login: 'author', displayName: 'Автор', role: 'admin' } as const;
beforeAll(async () => {
  env = await testDb();
});
afterAll(() => env.dispose());

describe('starting data: the example cards (migrations/0002)', () => {
  it('a new database lists the three examples, each in its theme, each a valid document', async () => {
    await env.reset({ examples: true });
    const list = await listDocuments(env.db, AUTHOR_ID);
    expect(list.map((d) => d.id).sort()).toEqual(EXAMPLES.map((e) => e.id).sort());
    for (const e of EXAMPLES) {
      const doc = e.build();
      const meta = list.find((d) => d.id === e.id);
      expect(meta).toMatchObject({
        title: doc.title,
        subtitle: doc.subtitle,
        themeId: e.themeId,
        sheetFormat: 'A5',
        orientation: 'landscape',
        lang: 'ru',
        revision: 1,
        visibility: 'shared',
      });
      const stored = await getDocument(env.db, e.id, AUTHOR);
      expect(validDocument(stored.body)).toEqual(doc);
    }
  });

  it('leaves existing documents alone and does not bring back a deleted example', async () => {
    await env.reset({ examples: true });
    const [first] = EXAMPLES;
    await env.db
      .prepare("UPDATE documents SET deleted_at = '2026-11-23T00:00:00.000Z' WHERE id = ?")
      .bind(first?.id)
      .run();
    await env.db
      .prepare(
        `INSERT INTO documents (id, title, subtitle, sheet_format, orientation, lang, created_at,
           updated_at, revision, body) SELECT 'mine', 'Моя схема', '', sheet_format, orientation,
           lang, created_at, updated_at, 7, body FROM documents WHERE id = ?`,
      )
      .bind(EXAMPLES[1]?.id)
      .run();
    // The seed once more, over a database the author has already worked in.
    const sql = readFileSync('migrations/0002_examples.sql', 'utf8');
    for (const line of sql.split('\n').filter((l) => l.startsWith('INSERT')))
      await env.db.prepare(line.replace(/;$/, '')).run();
    const list = await listDocuments(env.db, AUTHOR_ID);
    expect(list.map((d) => d.id).sort()).toEqual(
      ['mine', ...EXAMPLES.slice(1).map((e) => e.id)].sort(),
    );
    expect(list.find((d) => d.id === 'mine')?.revision).toBe(7);
  });
});

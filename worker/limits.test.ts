import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_STUDENT_DOCUMENTS,
  MAX_STUDENT_THEMES,
  MAX_THEME_NAME_LENGTH,
  MAX_TITLE_LENGTH,
  type Backup,
  type DocMeta,
  type Theme,
} from '../src/storage/contract.ts';
import { circuitDoc } from '../src/test-support/fixtures.ts';
import { CREATE, ifMatch, testApi, type TestApi } from './test-api.ts';

/**
 * Limits that keep a student from breaking the application by accident (ADR-047,
 * docs/DECISIONS.md): the length of titles and theme names for everybody, the number of
 * documents and themes for students only.
 */
// Hundreds of requests in one test: 5 s are not enough on a busy computer.
describe('limits (ADR-047)', { timeout: 30_000 }, () => {
  let api: TestApi;
  let anna: string;
  const NOW = '2026-12-10T10:00:00.000Z';
  beforeAll(async () => {
    api = await testApi();
  });
  beforeEach(async () => {
    await api.reset();
    api.setNow(NOW);
    anna = await api.addStudent('anna', 'Аня');
  });
  afterAll(() => api.dispose());

  const doc = (title = 'Мигалка', subtitle = '') => ({ ...circuitDoc(), title, subtitle });
  const errorOf = async (
    status: number,
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<string> =>
    (await api.ok<{ error: string }>(status, method, path, body, headers)).error;
  const count = async (table: 'documents' | 'themes', owner: string): Promise<number> =>
    (
      await api.db
        .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner_id = ? AND deleted_at IS NULL`)
        .bind(owner)
        .first<{ n: number }>()
    )?.n ?? 0;

  /** `n` documents of `owner`, written straight into the database. */
  async function seedDocuments(owner: string, n: number, prefix = 'seed'): Promise<void> {
    const body = JSON.stringify(doc());
    const insert = api.db.prepare(
      `INSERT INTO documents (id, title, subtitle, sheet_format, orientation, lang, theme_id,
         created_at, updated_at, revision, body, owner_id)
       VALUES (?, 'Мигалка', '', 'A5', 'landscape', 'ru', NULL, ?, ?, 1, ?, ?)`,
    );
    const rows = Array.from({ length: n }, (_, i) =>
      insert.bind(`${prefix}-${owner}-${i}`, NOW, NOW, body, owner),
    );
    for (let i = 0; i < rows.length; i += 50) await api.db.batch(rows.slice(i, i + 50));
  }

  /** Themes of `owner` up to `total` live ones, written straight into the database. */
  async function seedThemes(owner: string, total: number): Promise<void> {
    const have = await count('themes', owner);
    const insert = api.db.prepare(
      'INSERT INTO themes (id, name, sort, updated_at, owner_id) VALUES (?, ?, ?, ?, ?)',
    );
    const rows = Array.from({ length: total - have }, (_, i) =>
      insert.bind(`seed-${owner}-${i}`, `Тема ${i}`, have + i + 1, NOW, owner),
    );
    for (let i = 0; i < rows.length; i += 50) await api.db.batch(rows.slice(i, i + 50));
  }

  const backupOf = (
    documents: readonly { id: string; body: unknown }[],
    themes: readonly Theme[] = [],
  ): Backup => ({
    format: 'ecde-backup',
    version: 1,
    exportedAt: NOW,
    themes: [...themes],
    documents: documents.map((d) => ({ ...d, themeId: null, createdAt: NOW, updatedAt: NOW })),
  });

  describe('title and subtitle', () => {
    const long = 'Т'.repeat(MAX_TITLE_LENGTH + 1);
    const longest = 'Т'.repeat(MAX_TITLE_LENGTH);

    it('a title or subtitle of the allowed length is stored; one character more is refused', async () => {
      for (const who of [anna, 'author']) {
        api.as(who);
        const id = `ok-${who}`;
        await api.ok(201, 'PUT', `/api/documents/${id}`, { body: doc(longest, longest) }, CREATE);
        expect(
          await errorOf(400, 'PUT', `/api/documents/long-${who}`, { body: doc(long) }, CREATE),
        ).toBe('title-too-long');
        expect(
          await errorOf(
            400,
            'PUT',
            `/api/documents/long-${who}`,
            { body: doc('Мигалка', long) },
            CREATE,
          ),
        ).toBe('title-too-long');
        await api.ok(404, 'GET', `/api/documents/long-${who}`);
        // Saving and copying go the same way.
        expect(
          await errorOf(400, 'PUT', `/api/documents/${id}`, { body: doc(long) }, ifMatch(1)),
        ).toBe('title-too-long');
        expect(
          await errorOf(400, 'POST', `/api/documents/${id}/duplicate`, {
            id: `copy-${who}`,
            title: long,
          }),
        ).toBe('title-too-long');
        const read = await api.ok<{ meta: DocMeta }>(200, 'GET', `/api/documents/${id}`);
        expect(read.meta.revision).toBe(1);
      }
    });

    it('restore with a long title writes nothing', async () => {
      api.as(anna);
      const data = backupOf([
        { id: 'r1', body: doc() },
        { id: 'r2', body: doc(long) },
      ]);
      expect(await errorOf(400, 'POST', '/api/restore', data)).toBe('title-too-long');
      expect(await count('documents', anna)).toBe(0);
    });
  });

  describe('theme name', () => {
    const long = 'x'.repeat(MAX_THEME_NAME_LENGTH + 1);
    const longest = 'x'.repeat(MAX_THEME_NAME_LENGTH);

    it('a name of the allowed length is stored; one character more is refused', async () => {
      for (const who of [anna, 'author']) {
        api.as(who);
        const before = await count('themes', who);
        await api.ok(400, 'POST', '/api/themes', { id: `long-${who}`, name: long });
        await api.ok(400, 'POST', '/api/themes', {
          id: `huge-${who}`,
          name: 'x'.repeat(1_000_000),
        });
        expect(await count('themes', who)).toBe(before);
        await api.ok(201, 'POST', '/api/themes', {
          id: `t-${who}`,
          name: `${who} ${longest}`.slice(0, MAX_THEME_NAME_LENGTH),
        });
        await api.ok(400, 'PATCH', `/api/themes/t-${who}`, { name: long });
        const { themes } = await api.ok<{ themes: Theme[] }>(200, 'GET', '/api/themes');
        expect(themes.find((t) => t.id === `t-${who}`)?.name).toHaveLength(MAX_THEME_NAME_LENGTH);
      }
    });

    it('restore with a long theme name writes nothing', async () => {
      api.as(anna);
      const before = await count('themes', anna);
      const data = backupOf([{ id: 'r1', body: doc() }], [{ id: 'th', name: long, sort: 1 }]);
      await api.ok(400, 'POST', '/api/restore', data);
      expect(await count('themes', anna)).toBe(before);
      expect(await count('documents', anna)).toBe(0);
    });
  });

  describe('number of documents of a student', () => {
    it('at the limit a new document, a copy and a restore are refused; the list is as it was', async () => {
      await seedDocuments(anna, MAX_STUDENT_DOCUMENTS - 1);
      api.as(anna);
      await api.ok(201, 'PUT', '/api/documents/last', { body: doc('Последняя') }, CREATE);
      expect(await errorOf(409, 'PUT', '/api/documents/over', { body: doc() }, CREATE)).toBe(
        'too-many-documents',
      );
      expect(
        await errorOf(409, 'POST', '/api/documents/last/duplicate', { id: 'copy', title: 'Копия' }),
      ).toBe('too-many-documents');
      expect(
        await errorOf(409, 'POST', '/api/restore', backupOf([{ id: 'r1', body: doc() }])),
      ).toBe('too-many-documents');
      expect(await count('documents', anna)).toBe(MAX_STUDENT_DOCUMENTS);
      await api.ok(404, 'GET', '/api/documents/over');
      await api.ok(404, 'GET', '/api/documents/copy');
    });

    it('the same create sent again at the limit is still not an error (a lost answer)', async () => {
      await seedDocuments(anna, MAX_STUDENT_DOCUMENTS - 1);
      api.as(anna);
      await api.ok(201, 'PUT', '/api/documents/last', { body: doc('Последняя') }, CREATE);
      const again = await api.ok<{ meta: DocMeta }>(
        200,
        'PUT',
        '/api/documents/last',
        { body: doc('Последняя') },
        CREATE,
      );
      expect(again.meta.revision).toBe(1);
      // Saving an existing document is not creating one.
      await api.ok(200, 'PUT', '/api/documents/last', { body: doc('Правка') }, ifMatch(1));
    });

    it('a deleted document makes room again; deleted ones are not counted', async () => {
      await seedDocuments(anna, MAX_STUDENT_DOCUMENTS);
      api.as(anna);
      await api.ok(409, 'PUT', '/api/documents/over', { body: doc() }, CREATE);
      await api.ok(204, 'DELETE', `/api/documents/seed-${anna}-0`);
      await api.ok(201, 'PUT', '/api/documents/over', { body: doc() }, CREATE);
      await api.ok(409, 'PUT', '/api/documents/over2', { body: doc() }, CREATE);
    });

    it('restore is all or nothing: documents that fit are written, one more than fits — none', async () => {
      await seedDocuments(anna, MAX_STUDENT_DOCUMENTS - 2);
      api.as(anna);
      const three = backupOf([1, 2, 3].map((i) => ({ id: `r${i}`, body: doc() })));
      expect(await errorOf(409, 'POST', '/api/restore', three)).toBe('too-many-documents');
      expect(await count('documents', anna)).toBe(MAX_STUDENT_DOCUMENTS - 2);
      const two = backupOf([1, 2].map((i) => ({ id: `r${i}`, body: doc() })));
      await api.ok(200, 'POST', '/api/restore', two);
      expect(await count('documents', anna)).toBe(MAX_STUDENT_DOCUMENTS);
    });

    it('another student and the author are not limited by this student’s documents', async () => {
      await seedDocuments(anna, MAX_STUDENT_DOCUMENTS);
      const boris = await api.addStudent('boris');
      api.as(boris);
      await api.ok(201, 'PUT', '/api/documents/b1', { body: doc() }, CREATE);
      await seedDocuments('author', MAX_STUDENT_DOCUMENTS);
      api.as('author');
      await api.ok(201, 'PUT', '/api/documents/a1', { body: doc() }, CREATE);
      await api.ok(201, 'POST', '/api/documents/a1/duplicate', { id: 'a2', title: 'Копия' });
      await api.ok(200, 'POST', '/api/restore', backupOf([{ id: 'a3', body: doc() }]));
      expect(await count('documents', 'author')).toBe(MAX_STUDENT_DOCUMENTS + 3);
    });
  });

  describe('number of themes of a student', () => {
    it('at the limit a new theme is refused; a deleted theme makes room', async () => {
      await seedThemes(anna, MAX_STUDENT_THEMES - 1);
      api.as(anna);
      await api.ok(201, 'POST', '/api/themes', { id: 't-last', name: 'Последняя' });
      expect(await errorOf(409, 'POST', '/api/themes', { id: 't-over', name: 'Лишняя' })).toBe(
        'too-many-themes',
      );
      expect(await count('themes', anna)).toBe(MAX_STUDENT_THEMES);
      // Renaming and ordering are not creating.
      await api.ok(200, 'PATCH', '/api/themes/t-last', { name: 'Другое имя' });
      await api.ok(204, 'DELETE', '/api/themes/t-last');
      await api.ok(201, 'POST', '/api/themes', { id: 't-over', name: 'Лишняя' });
    });

    it('restore: themes found by name need no room; a new one over the limit writes nothing', async () => {
      await seedThemes(anna, MAX_STUDENT_THEMES);
      api.as(anna);
      const { themes } = await api.ok<{ themes: Theme[] }>(200, 'GET', '/api/themes');
      const known = themes[0];
      if (!known) throw new Error('no themes');
      const fits = backupOf([{ id: 'r1', body: doc() }], [{ ...known, id: 'other-id' }]);
      await api.ok(200, 'POST', '/api/restore', fits);
      const over = backupOf(
        [{ id: 'r2', body: doc() }],
        [{ id: 'th-new', name: 'Совсем новая', sort: 1 }],
      );
      expect(await errorOf(409, 'POST', '/api/restore', over)).toBe('too-many-themes');
      expect(await count('themes', anna)).toBe(MAX_STUDENT_THEMES);
      expect(await count('documents', anna)).toBe(1);
    });

    it('the author is not limited', async () => {
      await seedThemes('author', MAX_STUDENT_THEMES);
      api.as('author');
      await api.ok(201, 'POST', '/api/themes', { id: 't-over', name: 'Лишняя' });
      const more = backupOf([], [{ id: 'th-new', name: 'Совсем новая', sort: 1 }]);
      await api.ok(200, 'POST', '/api/restore', more);
      expect(await count('themes', 'author')).toBe(MAX_STUDENT_THEMES + 2);
    });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DOC_SCHEMA_VERSION, PLAIN_TEXT } from '../src/model/document.ts';
import { updateText } from '../src/commands/sheet.ts';
import { validDocument, type DocMeta } from '../src/storage/contract.ts';
import { circuitDoc, circuitDocV1, stage2Doc } from '../src/test-support/fixtures.ts';
import { CREATE, ifMatch, testApi, type TestApi } from './test-api.ts';

type MetaRes = { meta: DocMeta };
type DocRes = { meta: DocMeta; body: Record<string, unknown> };

describe('documents API (ACCEPTANCE stage 3: «API», «Конфликт»)', () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await testApi();
  });
  beforeEach(async () => {
    await api.reset();
    api.setNow('2026-11-22T10:00:00.000Z');
  });
  afterAll(() => api.dispose());

  const doc = (title = 'Мигалка') => ({ ...circuitDoc(), title, subtitle: 'Занятие 3' });
  const create = (id: string, body: unknown = doc(), themeId?: string | null) =>
    api.ok<MetaRes>(201, 'PUT', `/api/documents/${id}`, { body, themeId }, CREATE);

  it('create → list → read; the list columns come from the body', async () => {
    const { meta } = await create('d1', { ...doc(), lang: 'lv' }, 'theme-timers');
    expect(meta).toEqual({
      id: 'd1',
      title: 'Мигалка',
      subtitle: 'Занятие 3',
      themeId: 'theme-timers',
      sheetFormat: 'A5',
      orientation: 'landscape',
      lang: 'lv',
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-22T10:00:00.000Z',
      revision: 1,
      visibility: 'private',
    });
    const list = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(list.documents).toEqual([meta]);
    const read = await api.ok<DocRes>(200, 'GET', '/api/documents/d1');
    expect(read.meta).toEqual(meta);
    expect(read.body).toEqual({ ...doc(), lang: 'lv' });
  });

  it('save over the current revision: revision + 1, new date, new columns', async () => {
    await create('d1');
    api.setNow('2026-11-23T08:00:00.000Z');
    const body = {
      ...doc('Новое имя'),
      page: { format: 'A4', orientation: 'portrait', margin: 1000 },
    };
    const { meta } = await api.ok<MetaRes>(200, 'PUT', '/api/documents/d1', { body }, ifMatch(1));
    expect(meta).toMatchObject({
      title: 'Новое имя',
      sheetFormat: 'A4',
      orientation: 'portrait',
      revision: 2,
      createdAt: '2026-11-22T10:00:00.000Z',
      updatedAt: '2026-11-23T08:00:00.000Z',
    });
  });

  it('a stale revision gets 409 with the server version; the server copy is untouched', async () => {
    await create('d1');
    await api.ok(200, 'PUT', '/api/documents/d1', { body: doc('Правка с Mac') }, ifMatch(1));
    const res = await api.ok<DocRes & { error: string }>(
      409,
      'PUT',
      '/api/documents/d1',
      { body: doc('Правка с Windows') },
      ifMatch(1),
    );
    expect(res.error).toBe('conflict');
    expect(res.meta.revision).toBe(2);
    expect(res.body.title).toBe('Правка с Mac');
    const read = await api.ok<DocRes>(200, 'GET', '/api/documents/d1');
    expect(read.body.title).toBe('Правка с Mac');
    expect(read.meta.revision).toBe(2);
  });

  it('repeating a create with the same body is fine, with another body it is a conflict', async () => {
    const first = await create('d1');
    const again = await api.ok<MetaRes>(200, 'PUT', '/api/documents/d1', { body: doc() }, CREATE);
    expect(again.meta).toEqual(first.meta);
    const other = await api.ok<DocRes>(
      409,
      'PUT',
      '/api/documents/d1',
      { body: doc('Другая') },
      CREATE,
    );
    expect(other.body.title).toBe('Мигалка');
  });

  it('a save without If-Match or If-None-Match is refused', async () => {
    await api.ok(428, 'PUT', '/api/documents/d1', { body: doc() });
    await api.ok(400, 'PUT', '/api/documents/d1', { body: doc() }, { 'If-Match': 'abc' });
  });

  it('delete is soft: gone from the list, 404 on read and save, the row stays', async () => {
    await create('d1');
    await api.ok(204, 'DELETE', '/api/documents/d1');
    await api.ok(204, 'DELETE', '/api/documents/d1');
    const list = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(list.documents).toEqual([]);
    await api.ok(404, 'GET', '/api/documents/d1');
    await api.ok(404, 'PUT', '/api/documents/d1', { body: doc() }, ifMatch(1));
    await api.ok(409, 'PUT', '/api/documents/d1', { body: doc() }, CREATE);
    const row = await api.db
      .prepare('SELECT deleted_at FROM documents WHERE id = ?')
      .bind('d1')
      .first();
    expect(row?.deleted_at).toBe('2026-11-22T10:00:00.000Z');
  });

  it('duplicate: a new document with the given title, same theme, revision 1', async () => {
    await create('d1', doc(), 'theme-logic');
    await api.ok(200, 'PUT', '/api/documents/d1', { body: doc('Версия 2') }, ifMatch(1));
    const { meta } = await api.ok<MetaRes>(201, 'POST', '/api/documents/d1/duplicate', {
      id: 'd2',
      title: 'Версия 2 (копия)',
    });
    expect(meta).toMatchObject({
      id: 'd2',
      title: 'Версия 2 (копия)',
      themeId: 'theme-logic',
      revision: 1,
    });
    const copy = await api.ok<DocRes>(200, 'GET', '/api/documents/d2');
    expect(copy.body).toEqual({ ...doc('Версия 2 (копия)') });
    await api.ok(409, 'POST', '/api/documents/d1/duplicate', { id: 'd2', title: 'Ещё' });
    await api.ok(404, 'POST', '/api/documents/nope/duplicate', { id: 'd3', title: 'Ещё' });
  });

  it('moving to a theme changes neither the revision nor the date', async () => {
    const { meta } = await create('d1');
    api.setNow('2026-12-01T00:00:00.000Z');
    const moved = await api.ok<MetaRes>(200, 'PATCH', '/api/documents/d1', {
      themeId: 'theme-mcu',
    });
    expect(moved.meta).toEqual({ ...meta, themeId: 'theme-mcu' });
    const back = await api.ok<MetaRes>(200, 'PATCH', '/api/documents/d1', { themeId: null });
    expect(back.meta).toEqual(meta);
    await api.ok(400, 'PATCH', '/api/documents/d1', { themeId: 'no-such-theme' });
    await api.ok(404, 'PATCH', '/api/documents/nope', { themeId: null });
  });

  it('bodies are validated with the client schema and the model invariants', async () => {
    await api.ok(400, 'PUT', '/api/documents/d1', { body: { title: 'not a document' } }, CREATE);
    await api.ok(400, 'PUT', '/api/documents/d1', 'not json', CREATE);
    const d = doc();
    const dangling = {
      ...d,
      wires: [
        {
          id: 'wx',
          a: { kind: 'pin', part: 'ghost', pin: '1' },
          b: { kind: 'free', at: { x: 0, y: 0 } },
          bends: [],
        },
      ],
    };
    const res = await api.ok<{ error: string }>(
      400,
      'PUT',
      '/api/documents/d1',
      { body: dangling },
      CREATE,
    );
    expect(res.error).toBe('bad-document');
    await api.ok(
      400,
      'PUT',
      '/api/documents/d1',
      { body: doc(), themeId: 'no-such-theme' },
      CREATE,
    );
    const list = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(list.documents).toEqual([]);
  });

  it('a version 1 document is stored as the current version', async () => {
    const v1 = circuitDocV1();
    await create('d1', v1);
    const read = await api.ok<DocRes>(200, 'GET', '/api/documents/d1');
    expect(read.body.schema).toBe(DOC_SCHEMA_VERSION);
    expect(read.body.texts).toEqual([]);
  });

  it('a schema 2 row already in the database (the site before ADR-025) opens, takes formatting and saves', async () => {
    const v3 = stage2Doc();
    const v2 = {
      ...v3,
      schema: 2,
      texts: v3.texts.map(({ id, x, y, w, h, text }) => ({ id, x, y, w, h, text })),
    };
    // Straight into D1, as the rows on the site are: no PUT, no migration on the way in.
    await api.db
      .prepare(
        `INSERT INTO documents (id, title, subtitle, sheet_format, orientation, lang, created_at,
           updated_at, revision, body) VALUES ('old', ?, ?, 'A5', 'landscape', 'ru',
           '2026-11-22T10:00:00.000Z', '2026-11-22T10:00:00.000Z', 5, ?)`,
      )
      .bind(v2.title, v2.subtitle, JSON.stringify(v2))
      .run();
    const read = await api.ok<DocRes>(200, 'GET', '/api/documents/old');
    expect(read.body.schema).toBe(2); // the server hands out what it stores
    const opened = validDocument(read.body); // what the editor does with it
    expect(opened).toEqual(v3);
    const bold = updateText('t1', { bold: true })(opened);
    await api.ok(200, 'PUT', '/api/documents/old', { body: bold }, ifMatch(5));
    const saved = await api.ok<DocRes>(200, 'GET', '/api/documents/old');
    expect(saved.body.schema).toBe(DOC_SCHEMA_VERSION);
    expect(validDocument(saved.body)).toEqual(bold);
  });

  it('a body over the size limit is refused', async () => {
    const d = doc();
    const huge = {
      ...d,
      texts: [{ id: 't1', x: 0, y: 0, w: 1000, h: 1000, text: 'я'.repeat(800_000), ...PLAIN_TEXT }],
    };
    await api.ok(413, 'PUT', '/api/documents/d1', { body: huge }, CREATE);
  });

  it('SQL in a title or an id is stored as text', async () => {
    const title = "'; DROP TABLE documents; --";
    await create('d1', doc(title));
    const read = await api.ok<DocRes>(200, 'GET', '/api/documents/d1');
    expect(read.body.title).toBe(title);
    await api.ok(404, 'GET', `/api/documents/${encodeURIComponent("x' OR '1'='1")}`);
    // A malformed or oversized id is a client error, not a crash.
    await api.ok(400, 'GET', '/api/documents/%E0%A4%A');
    await api.ok(404, 'GET', `/api/documents/${'x'.repeat(65)}`);
    await api.ok(404, 'PUT', `/api/documents/${'x'.repeat(65)}`, { body: doc() }, CREATE);
  });

  it('unknown paths and methods are 404', async () => {
    await api.ok(404, 'GET', '/api/nothing');
    await api.ok(404, 'POST', '/api/documents');
    await api.ok(404, 'GET', '/api/documents/d1/duplicate/extra');
    await api.ok(200, 'GET', '/api/health');
  });
});

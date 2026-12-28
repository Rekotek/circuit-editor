import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DOC_SCHEMA_VERSION } from '../src/model/document.ts';
import type { Backup, DocMeta, RestoreResult, Theme } from '../src/storage/contract.ts';
import { circuitDoc, circuitDocV1, stage2Doc } from '../src/test-support/fixtures.ts';
import { CREATE, testApi, type TestApi } from './test-api.ts';

describe('backup and restore (ACCEPTANCE stage 3: «Резервная копия»)', () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await testApi();
  });
  beforeEach(() => api.reset());
  afterAll(() => api.dispose());

  const docs = async () =>
    (await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents')).documents;
  const themes = async () => (await api.ok<{ themes: Theme[] }>(200, 'GET', '/api/themes')).themes;
  const rowCount = async () =>
    (await api.db.prepare('SELECT COUNT(*) AS n FROM documents').first<{ n: number }>())?.n;

  async function fill(): Promise<Backup> {
    await api.ok(201, 'POST', '/api/themes', { id: 't-own', name: 'Датчики' });
    await api.ok(
      201,
      'PUT',
      '/api/documents/d1',
      { body: { ...circuitDoc(), title: 'Цепь' }, themeId: 't-own' },
      CREATE,
    );
    await api.ok(
      201,
      'PUT',
      '/api/documents/d2',
      { body: { ...stage2Doc(), title: 'Карточка' }, themeId: 'theme-basics' },
      CREATE,
    );
    await api.ok(
      201,
      'PUT',
      '/api/documents/d3',
      { body: { ...circuitDoc(), title: 'Без темы' } },
      CREATE,
    );
    await api.ok(201, 'PUT', '/api/documents/gone', { body: circuitDoc() }, CREATE);
    await api.ok(204, 'DELETE', '/api/documents/gone');
    return api.ok<Backup>(200, 'GET', '/api/backup');
  }

  it('backup → clean database → restore: every document and theme is back', async () => {
    const backup = await fill();
    expect(backup.documents.map((d) => d.id)).toEqual(['d1', 'd2', 'd3']);
    const before = { docs: await docs(), themes: await themes() };
    const bodies = await Promise.all(
      ['d1', 'd2', 'd3'].map((id) => api.ok(200, 'GET', `/api/documents/${id}`)),
    );

    await api.reset();
    expect(await docs()).toEqual([]);
    const result = await api.ok<RestoreResult>(200, 'POST', '/api/restore', backup);
    expect(result).toEqual({ documents: 3, themes: 1, newIds: 0 });

    expect(await themes()).toEqual(before.themes);
    const sorted = (list: DocMeta[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));
    expect(sorted(await docs())).toEqual(sorted(before.docs));
    const restored = await Promise.all(
      ['d1', 'd2', 'd3'].map((id) => api.ok(200, 'GET', `/api/documents/${id}`)),
    );
    expect(restored).toEqual(bodies);
  });

  it('restore over the same database overwrites nothing: taken ids get new ones', async () => {
    const backup = await fill();
    await api.ok(
      200,
      'PUT',
      '/api/documents/d1',
      { body: { ...circuitDoc(), title: 'Правка после копии' } },
      { 'If-Match': '1' },
    );
    const result = await api.ok<RestoreResult>(200, 'POST', '/api/restore', backup);
    expect(result).toEqual({ documents: 3, themes: 0, newIds: 3 });
    const list = await docs();
    expect(list).toHaveLength(6);
    expect(list.find((d) => d.id === 'd1')).toMatchObject({
      title: 'Правка после копии',
      revision: 2,
    });
    expect(list.filter((d) => d.title === 'Цепь')).toHaveLength(1);
    // The restored copy of d1 keeps the theme it had in the backup.
    expect(list.find((d) => d.title === 'Цепь')).toMatchObject({ themeId: 't-own', revision: 1 });
    expect((await themes()).filter((t) => t.name === 'Датчики')).toHaveLength(1);
  });

  it('the id of a deleted document is not reused', async () => {
    const backup = await fill();
    await api.ok(204, 'DELETE', '/api/documents/d3');
    const result = await api.ok<RestoreResult>(200, 'POST', '/api/restore', {
      ...backup,
      documents: backup.documents.filter((d) => d.id === 'd3'),
    });
    expect(result.newIds).toBe(1);
    expect((await docs()).filter((d) => d.title === 'Без темы')).toHaveLength(1);
  });

  it('themes are found by id, then by name; an unknown theme id on a document becomes "no theme"', async () => {
    const backup = await fill();
    await api.reset();
    await api.ok(200, 'PATCH', '/api/themes/theme-basics', { name: 'Начало' });
    await api.ok(201, 'POST', '/api/themes', { id: 'other-id', name: 'датчики' });
    const d1 = backup.documents[0]!;
    const result = await api.ok<RestoreResult>(200, 'POST', '/api/restore', {
      ...backup,
      documents: [...backup.documents, { ...d1, id: 'd9', themeId: 'not-in-backup' }],
    });
    expect(result.themes).toBe(0);
    const byId = Object.fromEntries((await docs()).map((d) => [d.id, d]));
    expect(byId.d1?.themeId).toBe('other-id');
    expect(byId.d2?.themeId).toBe('theme-basics');
    expect(byId.d9?.themeId).toBeNull();
    expect((await themes()).find((t) => t.id === 'theme-basics')?.name).toBe('Начало');
  });

  it('one bad document refuses the whole backup and writes nothing', async () => {
    const backup = await fill();
    await api.reset();
    const d1 = backup.documents[0]!;
    const bad = {
      ...backup,
      documents: [d1, { ...d1, id: 'd-bad', body: { schema: 2, title: 'обрезано' } }],
    };
    await api.ok(400, 'POST', '/api/restore', bad);
    await api.ok(400, 'POST', '/api/restore', { ...backup, format: 'something-else' });
    await api.ok(400, 'POST', '/api/restore', {
      ...backup,
      documents: [{ ...d1, updatedAt: 'вчера' }],
    });
    await api.ok(400, 'POST', '/api/restore', '{"format": "ecde-backup", "docu');
    expect(await rowCount()).toBe(0);
    expect(await themes()).toHaveLength(5);
  });

  it('a version 1 document in a backup is restored as the current version', async () => {
    const backup = await fill();
    await api.reset();
    const v1 = circuitDocV1('Старая');
    await api.ok(200, 'POST', '/api/restore', {
      ...backup,
      documents: [{ ...backup.documents[0]!, body: v1 }],
    });
    const read = await api.ok<{ body: { schema: number; title: string } }>(
      200,
      'GET',
      '/api/documents/d1',
    );
    expect(read.body).toMatchObject({ schema: DOC_SCHEMA_VERSION, title: 'Старая' });
  });

  it('the same id twice in one backup gives two documents', async () => {
    const backup = await fill();
    await api.reset();
    const d1 = backup.documents[0]!;
    const result = await api.ok<RestoreResult>(200, 'POST', '/api/restore', {
      ...backup,
      documents: [d1, d1],
    });
    expect(result.newIds).toBe(1);
    expect(await docs()).toHaveLength(2);
  });
});

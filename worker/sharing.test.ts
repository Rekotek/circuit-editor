import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Backup, DocMeta, SharedDoc, Theme } from '../src/storage/contract.ts';
import { circuitDoc } from '../src/test-support/fixtures.ts';
import { CREATE, ifMatch, testApi, type TestApi } from './test-api.ts';

type MetaRes = { meta: DocMeta };

/**
 * Workspaces (ADR-042, docs/DECISIONS.md): every user has their own documents and themes; a shared
 * document can be read and copied by everybody, a private one only by its owner and the admin;
 * nobody writes into another user's document.
 */
describe('per-user workspaces and read-only sharing', () => {
  let api: TestApi;
  let petya: string;
  let masha: string;
  beforeAll(async () => {
    api = await testApi();
  });
  beforeEach(async () => {
    await api.reset();
    petya = await api.addStudent('petya', 'Петя');
    masha = await api.addStudent('masha', 'Маша');
  });
  afterAll(() => api.dispose());

  const doc = (title = 'Мигалка') => ({ ...circuitDoc(), title });
  const create = (id: string, title?: string) =>
    api.ok<MetaRes>(201, 'PUT', `/api/documents/${id}`, { body: doc(title) }, CREATE);

  /** Petya makes p1 (private) and p2 (shared). */
  async function petyaDocs(): Promise<void> {
    api.as(petya);
    await create('p1', 'Петина тайна');
    await create('p2', 'Петина открытая');
    const { meta } = await api.ok<MetaRes>(200, 'PATCH', '/api/documents/p2', {
      visibility: 'shared',
    });
    expect(meta.visibility).toBe('shared');
  }

  it('the list holds only own documents', async () => {
    await petyaDocs();
    api.as(masha);
    await create('m1');
    const own = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(own.documents.map((d) => d.id)).toEqual(['m1']);
  });

  it('a private document of another user gives nothing away on any route', async () => {
    await petyaDocs();
    api.as(masha);
    const nothing = async (
      status: number,
      method: string,
      path: string,
      body?: unknown,
      h = {},
    ) => {
      const res = await api.call(method, path, body, h);
      const text = await res.text();
      expect(res.status, `${method} ${path}`).toBe(status);
      expect(text, `${method} ${path}`).not.toContain('Петина');
      expect(text, `${method} ${path}`).not.toContain('revision');
    };
    await nothing(404, 'GET', '/api/documents/p1');
    await nothing(404, 'PUT', '/api/documents/p1', { body: doc('Взлом') }, ifMatch(1));
    await nothing(409, 'PUT', '/api/documents/p1', { body: doc('Взлом') }, CREATE);
    await nothing(409, 'PUT', '/api/documents/p1', { body: doc('Петина тайна') }, CREATE);
    await nothing(404, 'PATCH', '/api/documents/p1', { themeId: null });
    await nothing(404, 'PATCH', '/api/documents/p1', { visibility: 'shared' });
    await nothing(404, 'DELETE', '/api/documents/p1');
    await nothing(404, 'POST', '/api/documents/p1/duplicate', { id: 'm-copy', title: 'Копия' });
    const shared = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(shared.documents.map((d) => d.id)).toEqual(['p2']);
    const backup = await api.ok<Backup>(200, 'GET', '/api/backup');
    expect(backup.documents).toEqual([]);
    // Petya's document is as it was.
    api.as(petya);
    const read = await api.ok<{ meta: DocMeta; body: { title: string } }>(
      200,
      'GET',
      '/api/documents/p1',
    );
    expect(read.body.title).toBe('Петина тайна');
    expect(read.meta.revision).toBe(1);
  });

  it('a shared document: others read it with the owner named, and cannot change it', async () => {
    await petyaDocs();
    api.as(masha);
    const read = await api.ok<{ meta: DocMeta; owner: { id: string; displayName: string } }>(
      200,
      'GET',
      '/api/documents/p2',
    );
    expect(read.owner).toEqual({ id: petya, displayName: 'Петя' });
    expect(read.meta.title).toBe('Петина открытая');
    const shared = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(shared.documents).toEqual([
      expect.objectContaining({ id: 'p2', ownerId: petya, ownerName: 'Петя' }),
    ]);
    await api.ok(403, 'PUT', '/api/documents/p2', { body: doc('Правка') }, ifMatch(1));
    await api.ok(409, 'PUT', '/api/documents/p2', { body: doc('Правка') }, CREATE);
    await api.ok(403, 'PATCH', '/api/documents/p2', { themeId: null });
    await api.ok(403, 'PATCH', '/api/documents/p2', { visibility: 'private' });
    await api.ok(403, 'DELETE', '/api/documents/p2');
    api.as(petya);
    const own = await api.ok<{ meta: DocMeta; owner?: unknown }>(200, 'GET', '/api/documents/p2');
    expect(own.owner).toBeUndefined();
    expect(own.meta.revision).toBe(1);
  });

  it('a copy of a shared document is the copier’s own: private, no theme, editable', async () => {
    api.as(petya);
    const petyaThemes = await api.ok<{ themes: Theme[] }>(200, 'GET', '/api/themes');
    const theme = petyaThemes.themes[0]?.id ?? '';
    await api.ok(
      201,
      'PUT',
      '/api/documents/p2',
      { body: doc('Петина открытая'), themeId: theme },
      CREATE,
    );
    await api.ok(200, 'PATCH', '/api/documents/p2', { visibility: 'shared' });
    api.as(masha);
    const { meta } = await api.ok<MetaRes>(201, 'POST', '/api/documents/p2/duplicate', {
      id: 'm-copy',
      title: 'Моя мигалка',
    });
    expect(meta).toMatchObject({ id: 'm-copy', title: 'Моя мигалка', themeId: null });
    expect(meta.visibility).toBe('private');
    await api.ok(200, 'PUT', '/api/documents/m-copy', { body: doc('Правлю') }, ifMatch(1));
    const own = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(own.documents.map((d) => d.id)).toEqual(['m-copy']);
    // A copy of an own document keeps its theme.
    api.as(petya);
    const again = await api.ok<MetaRes>(201, 'POST', '/api/documents/p2/duplicate', {
      id: 'p3',
      title: 'Ещё',
    });
    expect(again.meta.themeId).toBe(theme);
  });

  it('closing a shared document hides it again', async () => {
    await petyaDocs();
    api.as(petya);
    await api.ok(200, 'PATCH', '/api/documents/p2', { visibility: 'private' });
    api.as(masha);
    await api.ok(404, 'GET', '/api/documents/p2');
    const shared = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(shared.documents).toEqual([]);
  });

  it('the admin reads every document, private ones too, and writes into none', async () => {
    await petyaDocs();
    api.as('author');
    const shared = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(shared.documents.map((d) => d.id).sort()).toEqual(['p1', 'p2']);
    await api.ok(200, 'GET', '/api/documents/p1');
    await api.ok(403, 'PUT', '/api/documents/p1', { body: doc('Правка') }, ifMatch(1));
    await api.ok(403, 'DELETE', '/api/documents/p1');
    await api.ok(403, 'PATCH', '/api/documents/p1', { visibility: 'shared' });
    await api.ok(201, 'POST', '/api/documents/p1/duplicate', { id: 'a-copy', title: 'Копия' });
    const own = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(own.documents.map((d) => d.id)).toEqual(['a-copy']);
  });

  it('the admin closes a shared document of a student; opening one stays the owner’s (ADR-047)', async () => {
    await petyaDocs();
    api.as('author');
    const closed = await api.ok<MetaRes>(200, 'PATCH', '/api/documents/p2', {
      visibility: 'private',
    });
    expect(closed.meta).toMatchObject({ id: 'p2', visibility: 'private', revision: 1 });
    // The admin still has it in the list, now as a closed one; closing again changes nothing.
    const all = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(all.documents.find((d) => d.id === 'p2')?.visibility).toBe('private');
    await api.ok(200, 'PATCH', '/api/documents/p2', { visibility: 'private' });
    // Nothing else may be written into it, and it cannot be opened for the owner.
    await api.ok(403, 'PATCH', '/api/documents/p2', { visibility: 'shared' });
    await api.ok(403, 'PATCH', '/api/documents/p2', { themeId: null });
    await api.ok(403, 'PUT', '/api/documents/p2', { body: doc('Правка') }, ifMatch(1));
    await api.ok(403, 'DELETE', '/api/documents/p2');
    await api.ok(404, 'PATCH', '/api/documents/nothing', { visibility: 'private' });
    api.as(masha);
    await api.ok(404, 'GET', '/api/documents/p2');
    const shared = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(shared.documents).toEqual([]);
    // The owner keeps the document as it was and may open it again.
    api.as(petya);
    const own = await api.ok<{ meta: DocMeta; body: { title: string } }>(
      200,
      'GET',
      '/api/documents/p2',
    );
    expect(own.body.title).toBe('Петина открытая');
    expect(own.meta).toMatchObject({ visibility: 'private', revision: 1 });
    await api.ok(200, 'PATCH', '/api/documents/p2', { visibility: 'shared' });
  });

  it('shared documents of a blocked student are hidden from everybody but the admin (ADR-047)', async () => {
    await petyaDocs();
    api.as('author');
    await api.ok(200, 'PATCH', `/api/users/${petya}`, { disabled: true });
    api.as(masha);
    const hidden = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(hidden.documents).toEqual([]);
    const res = await api.call('GET', '/api/documents/p2');
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('Петина');
    await api.ok(404, 'POST', '/api/documents/p2/duplicate', { id: 'm-copy', title: 'Копия' });
    await api.ok(404, 'PATCH', '/api/documents/p2', { visibility: 'private' });
    // The admin still sees and reads them.
    api.as('author');
    const all = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(all.documents.map((d) => d.id).sort()).toEqual(['p1', 'p2']);
    await api.ok(200, 'GET', '/api/documents/p2');
    // Unblocked: the document is open again, nothing about it was changed.
    await api.ok(200, 'PATCH', `/api/users/${petya}`, { disabled: false });
    api.as(masha);
    const back = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(back.documents.map((d) => d.id)).toEqual(['p2']);
    await api.ok(200, 'GET', '/api/documents/p2');
  });

  it('a student does not see the author’s private documents; sees the examples', async () => {
    await api.reset({ examples: true });
    api.as('author');
    await create('a1', 'Черновик автора');
    const id = await api.addStudent('vasya');
    api.as(id);
    const shared = await api.ok<{ documents: SharedDoc[] }>(200, 'GET', '/api/shared');
    expect(shared.documents.map((d) => d.ownerName)).toEqual(['Автор', 'Автор', 'Автор']);
    expect(shared.documents.map((d) => d.id)).not.toContain('a1');
  });

  it('themes are per user: names may repeat, ids may not, others’ themes are out of reach', async () => {
    api.as(petya);
    await api.ok(201, 'POST', '/api/themes', { id: 'tp', name: 'Опыты' });
    api.as(masha);
    await api.ok(201, 'POST', '/api/themes', { id: 'tm', name: 'Опыты' });
    await api.ok(409, 'POST', '/api/themes', { id: 'tp', name: 'Другое' });
    await api.ok(404, 'PATCH', '/api/themes/tp', { name: 'Захват' });
    await api.ok(400, 'PUT', '/api/documents/m1', { body: doc(), themeId: 'tp' }, CREATE);
    await api.ok(204, 'DELETE', '/api/themes/tp');
    await api.ok(200, 'PUT', '/api/themes', { order: ['tp', 'tm'] });
    api.as(petya);
    const { themes } = await api.ok<{ themes: Theme[] }>(200, 'GET', '/api/themes');
    expect(themes.map((t) => t.name)).toContain('Опыты');
    expect(themes.find((t) => t.id === 'tp')?.sort).toBe(6);
  });

  it('deleting own theme moves only own documents to «no theme»', async () => {
    api.as(petya);
    await api.ok(201, 'POST', '/api/themes', { id: 'tp', name: 'Опыты' });
    await api.ok(201, 'PUT', '/api/documents/p1', { body: doc(), themeId: 'tp' }, CREATE);
    await api.ok(204, 'DELETE', '/api/themes/tp');
    const { documents } = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(documents[0]?.themeId).toBeNull();
  });

  it('restore goes into the restorer’s workspace; ids taken by others get new ones', async () => {
    await petyaDocs();
    api.as(petya);
    const backup = await api.ok<Backup>(200, 'GET', '/api/backup');
    expect(backup.documents.map((d) => d.id).sort()).toEqual(['p1', 'p2']);
    expect(backup.themes).toHaveLength(5);
    api.as(masha);
    const res = await api.ok<{ documents: number; newIds: number }>(
      200,
      'POST',
      '/api/restore',
      backup,
    );
    expect(res).toMatchObject({ documents: 2, newIds: 2 });
    const own = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(own.documents).toHaveLength(2);
    expect(own.documents.map((d) => d.id)).not.toContain('p1');
    expect(own.documents.every((d) => d.visibility === 'private')).toBe(true);
    api.as(petya);
    const petyaOwn = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    expect(petyaOwn.documents).toHaveLength(2);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import type { Doc } from '../model/document.ts';
import { FakeApi } from '../test-support/fake-api.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { ApiError } from './api.ts';
import { entryFrom, MemoryCache } from './cache.ts';
import { SyncEngine } from './sync.ts';

const titled = (title: string): Doc => ({ ...circuitDoc(), title });

describe('SyncEngine (ACCEPTANCE stage 3: «Конфликт», «Нет сети»)', () => {
  let api: FakeApi;
  let cache: MemoryCache;
  let engine: SyncEngine;
  let ids: number;

  beforeEach(() => {
    api = new FakeApi();
    cache = new MemoryCache();
    ids = 0;
    engine = new SyncEngine(api, cache, {
      newId: () => `new${++ids}`,
      copyTitle: (title, at) => `${title} (копия, ${at.toISOString().slice(0, 10)})`,
      now: () => new Date('2026-11-25T12:00:00.000Z'),
    });
  });

  /** A document that is on the server and open here, clean. */
  async function onServer(id = 'd1', doc = titled('Мигалка')): Promise<void> {
    await api.createDocument(id, doc, 'theme-timers');
    await engine.open(id);
    api.calls.length = 0;
  }

  /** The next create waits for `release`; `asked` resolves when it has been sent. */
  function holdCreate(): { asked: Promise<void>; release: () => void } {
    const createDocument = api.createDocument.bind(api);
    let release = (): void => undefined;
    let ask = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const asked = new Promise<void>((resolve) => (ask = resolve));
    api.createDocument = async (...args) => {
      ask();
      await held;
      return createDocument(...args);
    };
    return { asked, release };
  }

  it('open takes the server copy and caches it', async () => {
    await api.createDocument('d1', titled('Мигалка'), null);
    const opened = await engine.open('d1');
    expect(opened).toEqual({ doc: titled('Мигалка'), offline: false, dirty: false });
    expect(cache.entries.get('d1')).toMatchObject({ dirty: false, meta: { revision: 1 } });
  });

  it('open without a connection gives the cached copy; nothing cached is an error', async () => {
    await onServer();
    api.offline = true;
    expect(await engine.open('d1')).toEqual({
      doc: titled('Мигалка'),
      offline: true,
      dirty: false,
    });
    await expect(engine.open('never-seen')).rejects.toThrow('not reachable');
  });

  it('open of a document the server does not have: null, and the stale cache entry goes', async () => {
    await onServer();
    await api.deleteDocument('d1');
    expect(await engine.open('d1')).toBeNull();
    expect(cache.entries.has('d1')).toBe(false);
  });

  it('unsent local changes are not replaced by the server copy on open', async () => {
    await onServer();
    await engine.saveLocal('d1', titled('Моя правка'));
    api.serverEdit('d1', titled('Чужая правка'));
    const opened = await engine.open('d1');
    expect(opened).toEqual({ doc: titled('Моя правка'), offline: false, dirty: true });
  });

  it('a push that succeeds: saved, the cache holds the new revision and is clean', async () => {
    await onServer();
    await engine.saveLocal('d1', titled('Правка'));
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.calls).toEqual(['save d1 @1']);
    expect(api.docs.get('d1')?.doc.title).toBe('Правка');
    expect(cache.entries.get('d1')).toMatchObject({
      dirty: false,
      meta: { revision: 2, themeId: 'theme-timers' },
    });
    // Nothing to send: no request.
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.calls).toHaveLength(1);
  });

  it('no connection: offline, the change stays queued and the latest version goes out later', async () => {
    await onServer();
    api.offline = true;
    await engine.saveLocal('d1', titled('Правка 1'));
    expect(await engine.push('d1')).toEqual({ kind: 'offline' });
    await engine.saveLocal('d1', titled('Правка 2'));
    expect(await engine.push('d1')).toEqual({ kind: 'offline' });
    expect(cache.entries.get('d1')?.dirty).toBe(true);
    expect(api.docs.get('d1')?.doc.title).toBe('Мигалка');
    api.offline = false;
    expect(await engine.pushAll()).toEqual([{ kind: 'saved', pending: false }]);
    expect(api.docs.get('d1')).toMatchObject({ doc: { title: 'Правка 2' }, meta: { revision: 2 } });
  });

  it('an expired sign-in (401) keeps the change like a lost connection', async () => {
    await onServer();
    await engine.saveLocal('d1', titled('Правка'));
    api.refuseWith = new ApiError(401, 'unauthorized');
    expect(await engine.push('d1')).toEqual({ kind: 'offline' });
    expect(cache.entries.get('d1')?.dirty).toBe(true);
  });

  it('a stale revision: the local version becomes a copy, the server copy is not overwritten', async () => {
    await onServer();
    api.serverEdit('d1', titled('Правка с другого компьютера'));
    await engine.saveLocal('d1', titled('Моя правка'));
    const r = await engine.push('d1');
    expect(r).toEqual({
      kind: 'conflict',
      from: 'd1',
      id: 'new1',
      title: 'Моя правка (копия, 2026-11-25)',
    });
    expect(api.docs.get('d1')).toMatchObject({
      doc: { title: 'Правка с другого компьютера' },
      meta: { revision: 2 },
    });
    expect(api.docs.get('new1')).toMatchObject({
      doc: { title: 'Моя правка (копия, 2026-11-25)' },
      meta: { revision: 1, themeId: 'theme-timers' },
    });
    expect(cache.entries.has('d1')).toBe(false);
    expect(cache.entries.get('new1')).toMatchObject({ dirty: false, meta: { revision: 1 } });
  });

  it('a conflict without a connection for the copy: the copy waits in the cache', async () => {
    await onServer();
    api.serverEdit('d1', titled('Чужая'));
    await engine.saveLocal('d1', titled('Моя'));
    const createDocument = api.createDocument.bind(api);
    api.createDocument = () => {
      api.offline = true;
      return createDocument('x', titled('x'), null);
    };
    const r = await engine.push('d1');
    expect(r).toMatchObject({ kind: 'conflict', id: 'new1' });
    expect(cache.entries.get('new1')).toMatchObject({
      dirty: true,
      meta: null,
      themeId: 'theme-timers',
    });
    api.createDocument = createDocument;
    api.offline = false;
    await engine.pushAll();
    expect(api.docs.get('new1')?.doc.title).toBe('Моя (копия, 2026-11-25)');
    expect(api.docs.get('d1')?.doc.title).toBe('Чужая');
  });

  it('the save landed but its answer was lost: the retry makes no copy', async () => {
    await onServer();
    await engine.saveLocal('d1', titled('Правка'));
    api.loseNextAnswer = true;
    expect(await engine.push('d1')).toEqual({ kind: 'offline' });
    expect(api.docs.get('d1')?.meta.revision).toBe(2);
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect([...api.docs.keys()]).toEqual(['d1']);
    expect(cache.entries.get('d1')).toMatchObject({ dirty: false, meta: { revision: 2 } });
  });

  it('the document was deleted on the other computer: the local version is kept as a copy', async () => {
    await onServer();
    await api.deleteDocument('d1');
    await engine.saveLocal('d1', titled('Моя правка'));
    const r = await engine.push('d1');
    expect(r).toMatchObject({ kind: 'conflict', from: 'd1', id: 'new1' });
    expect(api.docs.get('new1')?.doc.title).toBe('Моя правка (копия, 2026-11-25)');
    expect(api.docs.has('d1')).toBe(false);
  });

  it('a document created without a connection reaches the server on pushAll', async () => {
    api.offline = true;
    const id = await engine.createLocal(titled('Новая'));
    expect(await engine.push(id)).toEqual({ kind: 'offline' });
    expect(await engine.open(id)).toEqual({ doc: titled('Новая'), offline: false, dirty: true });
    api.offline = false;
    await engine.pushAll();
    expect(api.docs.get(id)).toMatchObject({
      doc: { title: 'Новая' },
      meta: { revision: 1, themeId: null },
    });
    // The answer of a create lost: repeating it is not a conflict.
    const again = await engine.createLocal(titled('Ещё одна'));
    api.loseNextAnswer = true;
    expect(await engine.push(again)).toEqual({ kind: 'offline' });
    expect(await engine.push(again)).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.size).toBe(2);
  });

  it('a change made while a save is on its way stays queued', async () => {
    await onServer();
    await engine.saveLocal('d1', titled('Правка 1'));
    const saveDocument = api.saveDocument.bind(api);
    api.saveDocument = async (id, revision, doc) => {
      const meta = await saveDocument(id, revision, doc);
      await engine.saveLocal('d1', titled('Правка 2'));
      return meta;
    };
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: true });
    api.saveDocument = saveDocument;
    expect(cache.entries.get('d1')).toMatchObject({
      dirty: true,
      meta: { revision: 2 },
      doc: { title: 'Правка 2' },
    });
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')).toMatchObject({ doc: { title: 'Правка 2' }, meta: { revision: 3 } });
  });

  it('two pushes of one document run one after another, not with the same revision', async () => {
    await onServer();
    await engine.saveLocal('d1', titled('Правка'));
    const results = await Promise.all([engine.push('d1'), engine.push('d1')]);
    expect(results).toEqual([
      { kind: 'saved', pending: false },
      { kind: 'saved', pending: false },
    ]);
    expect(api.calls).toEqual(['save d1 @1']);
    expect([...api.docs.keys()]).toEqual(['d1']);
  });

  it('another refusal of the server is an error, and the change is kept', async () => {
    await onServer();
    await engine.saveLocal('d1', titled('Правка'));
    api.refuseWith = new ApiError(413, 'too-large');
    expect(await engine.push('d1')).toMatchObject({ kind: 'error' });
    expect(cache.entries.get('d1')?.dirty).toBe(true);
  });

  it('a create refused at the limit of documents is an error, not a conflict: no copy, sent later', async () => {
    const id = await engine.createLocal(titled('Новая'));
    api.refuseWith = new ApiError(409, 'too-many-documents');
    const refused = await engine.push(id);
    expect(refused).toMatchObject({ kind: 'error', id });
    // One request, no copy under a new id, the schematic waits as it was.
    expect(api.calls).toEqual([`create ${id}`]);
    expect([...cache.entries.keys()]).toEqual([id]);
    expect(cache.entries.get(id)).toMatchObject({ dirty: true, base: null });
    expect(cache.entries.get(id)?.doc.title).toBe('Новая');
    // Every later push asks once more, and no more than once.
    await engine.push(id);
    expect(api.calls).toEqual([`create ${id}`, `create ${id}`]);
    // Room was made: the same schematic goes through under its own id.
    api.refuseWith = undefined;
    expect(await engine.push(id)).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get(id)?.doc.title).toBe('Новая');
    expect(cache.entries.get(id)?.dirty).toBe(false);
  });

  it('a save refused for a long title is an error: the change is kept, no copy is made', async () => {
    await onServer();
    await engine.saveLocal('d1', titled('Правка'));
    api.refuseWith = new ApiError(400, 'title-too-long');
    expect(await engine.push('d1')).toMatchObject({ kind: 'error', id: 'd1' });
    expect(api.calls).toEqual(['save d1 @1']);
    expect([...cache.entries.keys()]).toEqual(['d1']);
    expect(cache.entries.get('d1')).toMatchObject({ dirty: true, doc: { title: 'Правка' } });
  });

  it('a conflict at the limit of documents: one copy, kept on this computer, sent later', async () => {
    await onServer();
    api.serverEdit('d1', titled('Чужая правка'));
    await engine.saveLocal('d1', titled('Моя правка'));
    const createDocument = api.createDocument.bind(api);
    api.createDocument = (id) => {
      api.calls.push(`create ${id}`);
      return Promise.reject(new ApiError(409, 'too-many-documents'));
    };
    const result = await engine.push('d1');
    expect(result).toMatchObject({ kind: 'conflict', from: 'd1', id: 'new1' });
    expect(api.calls).toEqual(['save d1 @1', 'create new1']);
    expect([...cache.entries.keys()]).toEqual(['new1']);
    expect(cache.entries.get('new1')).toMatchObject({ dirty: true, base: null });
    expect(
      engine
        .takeUnreported()
        .map((r) => r.kind)
        .sort(),
    ).toEqual(['conflict', 'error']);
    api.createDocument = createDocument;
    expect(await engine.push('new1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('new1')?.doc.title).toBe('Моя правка (копия, 2026-11-25)');
  });

  it('opened again while the copy of a conflict is being sent: the next change leaves the copy alone', async () => {
    await onServer();
    api.serverEdit('d1', titled('Чужая правка'));
    await engine.saveLocal('d1', titled('Моя правка'));
    const copy = holdCreate();
    const first = engine.push('d1');
    await copy.asked;
    // Not waiting for the send: it may hang for as long as the network does.
    const opened = await engine.open('d1');
    expect(opened).toEqual({ doc: titled('Чужая правка'), offline: false, dirty: false });
    copy.release();
    expect(await first).toMatchObject({ kind: 'conflict', from: 'd1', id: 'new1' });
    await engine.saveLocal('d1', titled('Правка поверх чужой'));
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')?.doc.title).toBe('Правка поверх чужой');
    expect(api.docs.get('new1')?.doc.title).toBe('Моя правка (копия, 2026-11-25)');
    expect(cache.entries.get('new1')?.doc.title).toBe('Моя правка (копия, 2026-11-25)');
    // Nobody has shown the conflict: the list still has to.
    expect(engine.takeUnreported()).toMatchObject([{ kind: 'conflict', id: 'new1' }]);
  });

  it('a change made in the original while the copy is still being sent stays in the original', async () => {
    await onServer();
    api.serverEdit('d1', titled('Чужая правка'));
    await engine.saveLocal('d1', titled('Моя правка'));
    const copy = holdCreate();
    const first = engine.push('d1');
    await copy.asked;
    await engine.open('d1');
    await engine.saveLocal('d1', titled('Правка поверх чужой'));
    const second = engine.push('d1');
    copy.release();
    await first;
    expect(await second).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')?.doc.title).toBe('Правка поверх чужой');
    expect(api.docs.get('new1')?.doc.title).toBe('Моя правка (копия, 2026-11-25)');
  });

  it('opened again at the very moment the change moves to a copy', async () => {
    await onServer();
    api.serverEdit('d1', titled('Чужая правка'));
    await engine.saveLocal('d1', titled('Моя правка'));
    const remove = cache.delete.bind(cache);
    let opening: ReturnType<typeof engine.open> | undefined;
    cache.delete = async (id) => {
      await remove(id);
      opening ??= engine.open('d1');
      // Enough turns for a read of the cache to get in between.
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await engine.push('d1');
    expect((await opening)?.doc.title).toBe('Чужая правка');
    await engine.saveLocal('d1', titled('Правка поверх чужой'));
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('new1')?.doc.title).toBe('Моя правка (копия, 2026-11-25)');
  });

  /** The next read of a document is answered only on `release`, with what the server has by then. */
  function holdGet(): { release: () => void } {
    const getDocument = api.getDocument.bind(api);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    api.getDocument = async (id) => {
      api.getDocument = getDocument;
      await held;
      return getDocument(id);
    };
    return { release };
  }

  it('a late answer to an abandoned opening does not let the next change overwrite a newer copy', async () => {
    await onServer();
    const get = holdGet();
    const abandoned = engine.open('d1');
    await engine.open('d1');
    api.serverEdit('d1', titled('Чужая правка'));
    get.release();
    await abandoned;
    // The editor shows revision 1: its change must not go out as one over revision 2.
    await engine.saveLocal('d1', titled('Моя правка'));
    expect(await engine.push('d1')).toMatchObject({ kind: 'conflict', id: 'new1' });
    expect(api.docs.get('d1')?.doc.title).toBe('Чужая правка');
  });

  it('changed in another tab while it is being opened: that change is opened, on its own revision', async () => {
    await onServer();
    const other = new SyncEngine(api, cache, {
      newId: () => 'copy2',
      copyTitle: (title) => `${title} (копия)`,
    });
    const get = holdGet();
    const opening = other.open('d1');
    await engine.saveLocal('d1', titled('Правка первой вкладки'));
    api.serverEdit('d1', titled('Чужая правка'));
    get.release();
    expect(await opening).toEqual({
      doc: titled('Правка первой вкладки'),
      offline: false,
      dirty: true,
    });
    expect(await other.push('d1')).toMatchObject({ kind: 'conflict', id: 'copy2' });
    expect(api.docs.get('d1')?.doc.title).toBe('Чужая правка');
    expect(api.docs.get('copy2')?.doc.title).toBe('Правка первой вкладки (копия)');
  });

  it('moved to a copy while it is being opened: the next change stays in the original', async () => {
    await onServer();
    const get = holdGet();
    const opening = engine.open('d1');
    await engine.saveLocal('d1', titled('Моя правка'));
    api.serverEdit('d1', titled('Чужая правка'));
    await engine.push('d1');
    get.release();
    expect((await opening)?.doc.title).toBe('Чужая правка');
    await engine.saveLocal('d1', titled('Поверх чужой'));
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('new1')?.doc.title).toBe('Моя правка (копия, 2026-11-25)');
  });

  it('deleted elsewhere while it is being opened: a change that waits is kept', async () => {
    await onServer();
    const get = holdGet();
    const opening = engine.open('d1');
    await engine.saveLocal('d1', titled('Моя правка'));
    await api.deleteDocument('d1');
    get.release();
    expect(await opening).toEqual({ doc: titled('Моя правка'), offline: false, dirty: true });
    expect(await engine.push('d1')).toMatchObject({ kind: 'conflict', id: 'new1' });
    expect(api.docs.get('new1')?.doc.title).toBe('Моя правка (копия, 2026-11-25)');
  });

  it('a broken cache record is not a document', () => {
    const d = titled('Мигалка');
    expect(entryFrom({ id: 'd1', doc: d, meta: null, themeId: null, dirty: true })?.doc).toEqual(d);
    expect(entryFrom(undefined)).toBeNull();
    expect(entryFrom({ id: 'd1', doc: { schema: 2 }, dirty: true })).toBeNull();
    const dangling = {
      ...d,
      wires: [
        {
          id: 'wx',
          a: { kind: 'node', node: 'ghost' },
          b: { kind: 'free', at: { x: 0, y: 0 } },
          bends: [],
        },
      ],
    };
    expect(entryFrom({ id: 'd1', doc: dangling, dirty: false })).toBeNull();
    expect(entryFrom({ id: 'd1', doc: d, meta: { revision: 'x' }, dirty: false })).toBeNull();
  });

  it('setTheme moves a document on the server without a new revision; a save goes on as before', async () => {
    await onServer();
    await engine.setTheme('d1', 'theme-basics');
    expect(api.docs.get('d1')?.meta).toMatchObject({ themeId: 'theme-basics', revision: 1 });
    expect(await engine.themeOf('d1')).toBe('theme-basics');
    await engine.saveLocal('d1', titled('Мигалка 2'));
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')?.meta).toMatchObject({ themeId: 'theme-basics', revision: 2 });
  });

  it('setTheme of a document the server does not have yet: the theme goes with the first send', async () => {
    api.offline = true;
    const id = await engine.createLocal(titled('Тест 1'));
    await engine.setTheme(id, 'theme-basics');
    expect(await engine.themeOf(id)).toBe('theme-basics');
    api.offline = false;
    await engine.setTheme(id, 'theme-logic');
    expect(api.docs.has(id)).toBe(false);
    expect(await engine.push(id)).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get(id)?.meta.themeId).toBe('theme-logic');
    expect(await engine.themeOf(id)).toBe('theme-logic');
  });

  it('setTheme does not overtake a create on its way', async () => {
    const id = await engine.createLocal(titled('Тест 1'));
    const pushed = engine.push(id);
    const moved = engine.setTheme(id, 'theme-basics');
    await Promise.all([pushed, moved]);
    expect(api.docs.get(id)?.meta.themeId).toBe('theme-basics');
    expect(await engine.themeOf(id)).toBe('theme-basics');
  });

  it('setTheme without a connection for a document on the server rejects and changes nothing', async () => {
    await onServer();
    api.offline = true;
    await expect(engine.setTheme('d1', 'theme-basics')).rejects.toThrow('not reachable');
    expect(await engine.themeOf('d1')).toBe('theme-timers');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Doc } from '../model/document.ts';
import { FakeApi } from '../test-support/fake-api.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { ApiError } from './api.ts';
import { FallbackCache, MemoryCache, type CacheEntry, type DocCache } from './cache.ts';
import { DocSession, type SaveStatus } from './session.ts';
import { SyncEngine } from './sync.ts';

/**
 * Defects found by the independent review of stage 3. IndexedDB answers later, never at once:
 * the cache of these tests does the same, so that reads and writes of two callers can interleave.
 */
class SlowCache extends MemoryCache {
  private tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));
  override async get(id: string): Promise<CacheEntry | null> {
    await this.tick();
    return super.get(id);
  }
  override async put(entry: CacheEntry): Promise<void> {
    await this.tick();
    return super.put(entry);
  }
  override async delete(id: string): Promise<void> {
    await this.tick();
    return super.delete(id);
  }
}

class BrokenCache implements DocCache {
  get(): Promise<CacheEntry | null> {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
  put(): Promise<void> {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
  delete(): Promise<void> {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
  all(): Promise<CacheEntry[]> {
    return Promise.reject(new Error('IndexedDB is not available'));
  }
}

const titled = (title: string): Doc => ({ ...circuitDoc(), title });

describe('sync: defects found by the stage 3 review', () => {
  let api: FakeApi;
  let cache: SlowCache;
  let ids: number;
  const engineOn = (c: DocCache = cache) =>
    new SyncEngine(api, c, {
      newId: () => `new${++ids}`,
      copyTitle: (title) => `${title} (копия)`,
    });

  beforeEach(async () => {
    api = new FakeApi();
    cache = new SlowCache();
    ids = 0;
    await api.createDocument('d1', titled('Исходная'), null);
  });

  it('two tabs on one document: the tab with the stale copy gets a conflict, not a silent overwrite', async () => {
    const tabA = engineOn();
    const tabB = engineOn();
    await tabA.open('d1');
    await tabB.open('d1');
    await tabB.saveLocal('d1', titled('Правка вкладки B'));
    expect(await tabB.push('d1')).toMatchObject({ kind: 'saved' });
    expect(api.docs.get('d1')?.meta.revision).toBe(2);

    await tabA.saveLocal('d1', titled('Правка вкладки A'));
    expect(await tabA.push('d1')).toMatchObject({ kind: 'conflict', from: 'd1', id: 'new1' });
    expect(api.docs.get('d1')).toMatchObject({
      doc: { title: 'Правка вкладки B' },
      meta: { revision: 2 },
    });
    expect(api.docs.get('new1')?.doc.title).toBe('Правка вкладки A (копия)');
  });

  it('a stale tab reloaded with its unsent change still gets the conflict', async () => {
    const tabA = engineOn();
    const tabB = engineOn();
    await tabA.open('d1');
    await tabB.open('d1');
    await tabB.saveLocal('d1', titled('B'));
    await tabB.push('d1');
    await tabA.saveLocal('d1', titled('A'));
    // Tab A is reloaded before it sent anything: a new engine over the same cache.
    const reloaded = engineOn();
    expect(await reloaded.pushAll()).toMatchObject([{ kind: 'conflict', from: 'd1' }]);
    expect(api.docs.get('d1')?.doc.title).toBe('B');
  });

  it('a save whose answer was lost, then another edit: no false conflict, no copy', async () => {
    const engine = engineOn();
    await engine.open('d1');
    await engine.saveLocal('d1', titled('Правка 1'));
    api.loseNextAnswer = true;
    expect(await engine.push('d1')).toEqual({ kind: 'offline' });
    await engine.saveLocal('d1', titled('Правка 2'));
    expect(await engine.push('d1')).toMatchObject({ kind: 'saved' });
    expect([...api.docs.keys()]).toEqual(['d1']);
    expect(api.docs.get('d1')).toMatchObject({ doc: { title: 'Правка 2' }, meta: { revision: 3 } });
  });

  it('the same after a reload in between: what was sent is remembered in the cache', async () => {
    const engine = engineOn();
    await engine.open('d1');
    await engine.saveLocal('d1', titled('Правка 1'));
    api.loseNextAnswer = true;
    await engine.push('d1');
    await engine.saveLocal('d1', titled('Правка 2'));
    expect(await engineOn().pushAll()).toMatchObject([{ kind: 'saved' }]);
    expect([...api.docs.keys()]).toEqual(['d1']);
    expect(api.docs.get('d1')?.doc.title).toBe('Правка 2');
  });

  it('a create whose answer was lost, then another edit: one document, not two', async () => {
    const engine = engineOn();
    const id = await engine.createLocal(titled('Новая'));
    api.loseNextAnswer = true;
    expect(await engine.push(id)).toEqual({ kind: 'offline' });
    await engine.saveLocal(id, titled('Новая, правка'));
    expect(await engine.push(id)).toMatchObject({ kind: 'saved' });
    expect([...api.docs.keys()]).toEqual(['d1', id]);
    expect(api.docs.get(id)).toMatchObject({
      doc: { title: 'Новая, правка' },
      meta: { revision: 2 },
    });
  });

  it('an edit made while a save is on its way is neither lost nor turned into a copy', async () => {
    const engine = engineOn();
    await engine.open('d1');
    await engine.saveLocal('d1', titled('Правка 1'));
    // Many interleavings: the edit lands at different moments of the request.
    for (let delay = 0; delay < 8; delay++) {
      const pushing = engine.push('d1');
      await new Promise((r) => setTimeout(r, delay));
      const next = titled(`Правка ${delay + 2}`);
      const saving = engine.saveLocal('d1', next);
      await Promise.all([pushing, saving]);
      expect(await engine.push('d1')).toMatchObject({ kind: 'saved', pending: false });
      expect([...api.docs.keys()], `delay ${delay}`).toEqual(['d1']);
      expect(api.docs.get('d1')?.doc.title, `delay ${delay}`).toBe(next.title);
      expect(cache.entries.get('d1')?.dirty).toBe(false);
    }
  });

  it('an edit made while the conflict copy is being made goes into the copy: one copy, no orphan', async () => {
    const engine = engineOn();
    await engine.open('d1');
    api.serverEdit('d1', titled('Чужая'));
    await engine.saveLocal('d1', titled('Моя'));
    for (const delay of [0, 2, 4, 8]) void delay;
    const pushing = engine.push('d1');
    await new Promise((r) => setTimeout(r, 3));
    const saving = engine.saveLocal('d1', titled('Моя, дальше'));
    const [result] = await Promise.all([pushing, saving]);
    expect(result).toMatchObject({ kind: 'conflict', id: 'new1' });
    await engine.pushAll();
    await engineOn().pushAll();
    expect([...api.docs.keys()].sort()).toEqual(['d1', 'new1']);
    expect(api.docs.get('d1')?.doc.title).toBe('Чужая');
    expect(api.docs.get('new1')?.doc.title).toBe('Моя, дальше');
    expect([...cache.entries.keys()]).toEqual(['new1']);
  });

  it('a conflict nobody was there to hear is kept for the next page', async () => {
    const engine = engineOn();
    await engine.open('d1');
    api.serverEdit('d1', titled('Чужая'));
    await engine.saveLocal('d1', titled('Моя'));
    const statuses: SaveStatus[] = [];
    const heard: unknown[] = [];
    const session = new DocSession(engine, 'd1', {
      onStatus: (s) => statuses.push(s),
      onConflict: (r) => heard.push(r),
    });
    // The author leaves the editor: the last flush runs, the session is gone before the answer.
    const flushing = session.flush();
    session.dispose();
    await flushing;
    expect(heard).toEqual([]);
    expect(engine.takeUnreported()).toMatchObject([{ kind: 'conflict', from: 'd1', id: 'new1' }]);
    expect(engine.takeUnreported()).toEqual([]);
  });

  it('a conflict the editor showed is not reported a second time', async () => {
    const engine = engineOn();
    await engine.open('d1');
    api.serverEdit('d1', titled('Чужая'));
    await engine.saveLocal('d1', titled('Моя'));
    const heard: unknown[] = [];
    const session = new DocSession(engine, 'd1', {
      onStatus: () => undefined,
      onConflict: (r) => heard.push(r),
    });
    await session.flush();
    expect(heard).toHaveLength(1);
    expect(engine.takeUnreported()).toEqual([]);
    session.dispose();
  });

  it('pushAll keeps conflicts and refusals for the page to show', async () => {
    const engine = engineOn();
    await engine.open('d1');
    await engine.saveLocal('d1', titled('Моя'));
    api.refuseWith = new ApiError(413, 'too-large');
    await engine.pushAll();
    expect(engine.takeUnreported()).toMatchObject([{ kind: 'error' }]);
  });

  it('«Сохранено» is not reported while a change made during the save still waits', async () => {
    const engine = engineOn();
    await engine.open('d1');
    const seen: { status: SaveStatus; onServer: string | undefined }[] = [];
    const session = new DocSession(engine, 'd1', {
      onStatus: (status) => seen.push({ status, onServer: api.docs.get('d1')?.doc.title }),
      onConflict: () => undefined,
      delayMs: 20,
    });
    session.schedule(titled('первая'));
    // The server has answered; the cache is still being updated (it is slow): the next edit.
    await vi.waitFor(() => expect(api.docs.get('d1')?.doc.title).toBe('первая'), { interval: 1 });
    session.schedule(titled('вторая'));
    await vi.waitFor(() => expect(api.docs.get('d1')?.doc.title).toBe('вторая'), { interval: 1 });
    await vi.waitFor(() => expect(seen.at(-1)?.status).toBe('saved'));
    expect(seen).toEqual([
      { status: 'saving', onServer: 'Исходная' },
      { status: 'saved', onServer: 'вторая' },
    ]);
    session.dispose();
  });

  it('a session that opens a document already moved to its conflict copy is told so', async () => {
    const engine = engineOn();
    await engine.open('d1');
    api.serverEdit('d1', titled('Чужая'));
    await engine.saveLocal('d1', titled('Моя'));
    // The first session (React runs the effect twice in development) is gone before the answer.
    const first = new DocSession(engine, 'd1', {
      onStatus: () => undefined,
      onConflict: () => undefined,
    });
    const flushing = first.flush();
    first.dispose();
    await flushing;
    const heard: unknown[] = [];
    const second = new DocSession(engine, 'd1', {
      onStatus: () => undefined,
      onConflict: (r) => heard.push(r),
    });
    await second.flush();
    expect(heard).toMatchObject([
      { kind: 'conflict', from: 'd1', id: 'new1', title: 'Моя (копия)' },
    ]);
    expect(second.id).toBe('new1');
    expect(engine.takeUnreported()).toEqual([]);
    second.dispose();
  });

  it('after a conflict the original can be opened and edited again: the copy is not touched', async () => {
    const engine = engineOn();
    await engine.open('d1');
    api.serverEdit('d1', titled('Чужая'));
    await engine.saveLocal('d1', titled('Моя'));
    expect(await engine.push('d1')).toMatchObject({ kind: 'conflict', id: 'new1' });
    // Back to the list, then the original schematic again, in the same page.
    expect(await engine.open('d1')).toMatchObject({ doc: { title: 'Чужая' }, dirty: false });
    await engine.saveLocal('d1', titled('Чужая, моя правка'));
    expect(await engine.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')).toMatchObject({
      doc: { title: 'Чужая, моя правка' },
      meta: { revision: 3 },
    });
    expect(api.docs.get('new1')).toMatchObject({
      doc: { title: 'Моя (копия)' },
      meta: { revision: 1 },
    });
    expect([...api.docs.keys()].sort()).toEqual(['d1', 'new1']);
  });

  it("another tab (the list page) sends this tab's unsent change: the next edit here is no conflict", async () => {
    const editor = engineOn();
    const list = engineOn();
    await editor.open('d1');
    api.offline = true;
    await editor.saveLocal('d1', titled('Правка 1'));
    expect(await editor.push('d1')).toEqual({ kind: 'offline' });
    api.offline = false;
    // The connection is back: the list tab is the first to send what waits.
    expect(await list.pushAll()).toMatchObject([{ kind: 'saved' }]);
    expect(await editor.push('d1')).toMatchObject({ kind: 'saved' });
    await editor.saveLocal('d1', titled('Правка 2'));
    expect(await editor.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect([...api.docs.keys()]).toEqual(['d1']);
    expect(api.docs.get('d1')).toMatchObject({ doc: { title: 'Правка 2' }, meta: { revision: 3 } });
  });

  it('several sends without an answer in a row: any of them may be what the server has', async () => {
    const engine = engineOn();
    await engine.open('d1');
    await engine.saveLocal('d1', titled('B'));
    api.loseNextAnswer = true;
    expect(await engine.push('d1')).toEqual({ kind: 'offline' });
    await engine.saveLocal('d1', titled('C'));
    api.offline = true;
    expect(await engine.push('d1')).toEqual({ kind: 'offline' });
    await engine.saveLocal('d1', titled('D'));
    api.offline = false;
    expect(await engine.push('d1')).toMatchObject({ kind: 'saved' });
    expect([...api.docs.keys()]).toEqual(['d1']);
    expect(api.docs.get('d1')?.doc.title).toBe('D');
  });

  it('a refusal of the conflict copy itself is kept for the author', async () => {
    const engine = engineOn();
    await engine.open('d1');
    api.serverEdit('d1', titled('Чужая'));
    await engine.saveLocal('d1', titled('Моя'));
    const createDocument = api.createDocument.bind(api);
    api.createDocument = () => Promise.reject(new ApiError(413, 'too-large'));
    await engine.push('d1');
    api.createDocument = createDocument;
    expect(
      engine
        .takeUnreported()
        .map((r) => r.kind)
        .sort(),
    ).toEqual(['conflict', 'error']);
  });

  it('open with an expired sign-in (401) gives the cached copy, like no connection', async () => {
    const engine = engineOn();
    await engine.open('d1');
    api.getDocument = () => Promise.reject(new ApiError(401, 'unauthorized'));
    expect(await engine.open('d1')).toMatchObject({ doc: { title: 'Исходная' }, offline: true });
  });
});

describe('session: the cache cannot be written', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('with a fallback the change still reaches the server before «Сохранено»', async () => {
    const api = new FakeApi();
    await api.createDocument('d1', titled('Исходная'), null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const engine = new SyncEngine(api, new FallbackCache(new BrokenCache(), new MemoryCache()), {
      newId: () => 'n',
      copyTitle: (t) => t,
    });
    await engine.open('d1');
    const statuses: SaveStatus[] = [];
    const session = new DocSession(engine, 'd1', {
      onStatus: (s) => statuses.push(s),
      onConflict: () => undefined,
    });
    session.schedule(titled('Правка'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(api.docs.get('d1')?.doc.title).toBe('Правка');
    expect(statuses).toEqual(['saving', 'saved']);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    session.dispose();
  });

  /** Works until told to break; what it had stays in it, out of reach. */
  class BreakingCache extends MemoryCache {
    broken = false;
    private guard<T>(op: () => Promise<T>): Promise<T> {
      return this.broken ? Promise.reject(new Error('the connection was lost')) : op();
    }
    override get(id: string): Promise<CacheEntry | null> {
      return this.guard(() => super.get(id));
    }
    override put(entry: CacheEntry): Promise<void> {
      return this.guard(() => super.put(entry));
    }
    override delete(id: string): Promise<void> {
      return this.guard(() => super.delete(id));
    }
    override all(): Promise<CacheEntry[]> {
      return this.guard(() => super.all());
    }
  }

  const withFallback = async () => {
    const api = new FakeApi();
    await api.createDocument('d1', titled('Исходная'), null);
    const idb = new BreakingCache();
    let ids = 0;
    const engine = () =>
      new SyncEngine(api, new FallbackCache(idb, new MemoryCache()), {
        newId: () => `n${++ids}`,
        copyTitle: (t) => `${t} (копия)`,
      });
    return { api, idb, engine };
  };

  it('breaks between writing the change and sending it: the change still reaches the server', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { api, idb, engine } = await withFallback();
    const tab = engine();
    await tab.open('d1');
    await tab.saveLocal('d1', titled('Правка'));
    idb.broken = true;
    expect(await tab.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')?.doc.title).toBe('Правка');
    // The next change goes on from there: no conflict with our own save.
    await tab.saveLocal('d1', titled('Ещё правка'));
    expect(await tab.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect([...api.docs.values()].map((d) => d.doc.title)).toEqual(['Ещё правка']);
    warn.mockRestore();
  });

  it('breaks after a change left from an earlier visit was opened: it is sent, too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { api, idb, engine } = await withFallback();
    const before = engine();
    await before.open('d1');
    await before.saveLocal('d1', titled('Вчерашняя'));
    const tab = engine();
    expect(await tab.open('d1')).toMatchObject({ dirty: true });
    idb.broken = true;
    expect(await tab.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')?.doc.title).toBe('Вчерашняя');
    warn.mockRestore();
  });

  it('breaks after the list was read: a change of another tab is not sent from memory', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { api, idb, engine } = await withFallback();
    const editor = engine();
    await editor.open('d1');
    await editor.saveLocal('d1', titled('Первая'));
    const created = await editor.createLocal(titled('Новая'));
    const mine = new FallbackCache(idb, new MemoryCache());
    const tab = new SyncEngine(api, mine, { newId: () => 'copy', copyTitle: (t) => t });
    await mine.all();
    // The other tab sends its change and one more, and deletes the new schematic.
    await editor.push('d1');
    await editor.saveLocal('d1', titled('Вторая'));
    await editor.push('d1');
    idb.entries.delete(created);
    idb.broken = true;
    await tab.pushAll();
    expect([...api.docs.values()].map((d) => d.doc.title)).toEqual(['Вторая']);
    warn.mockRestore();
  });

  it('breaks for another call while a waiting change is being opened: it is still sent', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { api, idb } = await withFallback();
    const before = new SyncEngine(api, idb, { newId: () => 'n', copyTitle: (t) => t });
    await before.open('d1');
    await before.saveLocal('d1', titled('Вчерашняя'));
    const cache = new FallbackCache(idb, new MemoryCache());
    const tab = new SyncEngine(api, cache, { newId: () => 'n', copyTitle: (t) => t });
    const get = idb.get.bind(idb);
    idb.get = async (id) => {
      const entry = await get(id);
      idb.get = get;
      idb.broken = true;
      await cache.get('other');
      return entry;
    };
    expect(await tab.open('d1')).toMatchObject({ dirty: true });
    expect(await tab.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')?.doc.title).toBe('Вчерашняя');
    warn.mockRestore();
  });

  describe('refuses to write but can be read (a full disk)', () => {
    const fullDisk = async () => {
      const { api, idb, engine } = await withFallback();
      await api.createDocument('d2', titled('Вторая схема'), null);
      const before = engine();
      for (const id of ['d1', 'd2']) {
        await before.open(id);
        await before.saveLocal(id, titled(`Вчерашняя ${id}`));
      }
      const put = idb.put.bind(idb);
      idb.put = () => Promise.reject(new Error('QuotaExceededError'));
      const cache = new FallbackCache(idb, new MemoryCache());
      const tab = new SyncEngine(api, cache, { newId: () => 'copy', copyTitle: (t) => t });
      const unsent = async () => (await cache.all()).filter((e) => e.dirty).map((e) => e.id);
      await tab.createLocal(titled('Новая'), null, 'new');
      return { api, tab, unsent, put };
    };
    let warn: { mockRestore: () => void };
    beforeEach(() => {
      warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    it('changes of an earlier visit still count as unsent, also after one is opened', async () => {
      const { tab, unsent } = await fullDisk();
      expect((await unsent()).sort()).toEqual(['d1', 'd2', 'new']);
      expect(await tab.open('d1')).toMatchObject({ doc: { title: 'Вчерашняя d1' }, dirty: true });
      expect((await unsent()).sort()).toEqual(['d1', 'd2', 'new']);
    });

    it('all of them are sent, once', async () => {
      const { api, tab, unsent } = await fullDisk();
      const results = await tab.pushAll();
      expect(results.map((r) => r.kind)).toEqual(['saved', 'saved', 'saved']);
      expect([...api.docs.values()].map((d) => d.doc.title).sort()).toEqual([
        'Вчерашняя d1',
        'Вчерашняя d2',
        'Новая',
      ]);
      expect(await unsent()).toEqual([]);
    });

    it('a change another tab has written since counts', async () => {
      const { api, tab, unsent, put } = await fullDisk();
      await api.createDocument('d3', titled('Третья'), null);
      await tab.themeOf('d3');
      await put({
        id: 'd3',
        doc: titled('Правка другой вкладки'),
        meta: null,
        base: 1,
        themeId: null,
        dirty: true,
      });
      expect(await unsent()).toContain('d3');
    });
  });

  it('breaks for another call while the change is being written: the change is not lost', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { idb } = await withFallback();
    const cache = new FallbackCache(idb, new MemoryCache());
    const put = idb.put.bind(idb);
    let written: () => void = () => undefined;
    idb.put = async (entry) => {
      await put(entry);
      await new Promise<void>((resolve) => (written = resolve));
    };
    const entry: CacheEntry = {
      id: 'd1',
      doc: titled('Правка'),
      meta: null,
      base: null,
      themeId: null,
      dirty: true,
    };
    const writing = cache.put(entry);
    await Promise.resolve();
    idb.broken = true;
    await cache.get('other');
    written();
    await writing;
    expect(await cache.get('d1')).toBe(entry);
    warn.mockRestore();
  });

  it('breaks after everything was sent: nothing is sent twice', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { api, idb, engine } = await withFallback();
    const tab = engine();
    await tab.open('d1');
    await tab.saveLocal('d1', titled('Правка'));
    await tab.push('d1');
    const revision = api.docs.get('d1')?.meta.revision;
    idb.broken = true;
    expect(await tab.pushAll()).toEqual([]);
    expect(api.docs.get('d1')?.meta.revision).toBe(revision);
    expect(api.docs.size).toBe(1);
    warn.mockRestore();
  });

  it('without any working cache the status is an error, never «Сохранено»', async () => {
    const api = new FakeApi();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const engine = new SyncEngine(api, new BrokenCache(), {
      newId: () => 'n',
      copyTitle: (t) => t,
    });
    const statuses: SaveStatus[] = [];
    const session = new DocSession(engine, 'd1', {
      onStatus: (s) => statuses.push(s),
      onConflict: () => undefined,
    });
    session.schedule(titled('Правка'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(statuses).toEqual(['saving', 'error']);
    warn.mockRestore();
    session.dispose();
  });
});

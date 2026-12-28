import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Doc } from '../model/document.ts';
import { FakeApi } from '../test-support/fake-api.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { ApiError } from './api.ts';
import { MemoryCache } from './cache.ts';
import { DocSession, type SaveStatus } from './session.ts';
import { SyncEngine, type PushResult } from './sync.ts';

const titled = (title: string): Doc => ({ ...circuitDoc(), title });

describe('DocSession: autosave of the open document', () => {
  let api: FakeApi;
  let cache: MemoryCache;
  let engine: SyncEngine;
  let statuses: SaveStatus[];
  let conflicts: PushResult[];
  let session: DocSession;

  beforeEach(async () => {
    vi.useFakeTimers();
    api = new FakeApi();
    cache = new MemoryCache();
    engine = new SyncEngine(api, cache, { newId: () => 'copy1', copyTitle: (t) => `${t} (копия)` });
    await api.createDocument('d1', titled('Мигалка'), null);
    await engine.open('d1');
    api.calls.length = 0;
    statuses = [];
    conflicts = [];
    session = new DocSession(engine, 'd1', {
      onStatus: (s) => statuses.push(s),
      onConflict: (r) => conflicts.push(r),
    });
  });
  afterEach(() => {
    session.dispose();
    vi.useRealTimers();
  });

  it('a burst of changes: one request 1.5 s after the last one, «Сохранено» after the answer', async () => {
    session.schedule(titled('а'));
    await vi.advanceTimersByTimeAsync(1000);
    session.schedule(titled('б'));
    await vi.advanceTimersByTimeAsync(1499);
    expect(api.calls).toEqual([]);
    expect(statuses).toEqual(['saving']);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.calls).toEqual(['save d1 @1']);
    expect(api.docs.get('d1')?.doc.title).toBe('б');
    expect(statuses).toEqual(['saving', 'saved']);
  });

  it('every change is in the cache at once, before the timer: a closed tab loses nothing', async () => {
    session.schedule(titled('успел'));
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.entries.get('d1')).toMatchObject({ dirty: true, doc: { title: 'успел' } });
    expect(api.calls).toEqual([]);
    // The next start of the application sends it.
    session.dispose();
    await engine.pushAll();
    expect(api.docs.get('d1')?.doc.title).toBe('успел');
  });

  it('flush sends at once', async () => {
    session.schedule(titled('сразу'));
    await session.flush();
    expect(api.docs.get('d1')?.doc.title).toBe('сразу');
    expect(statuses).toEqual(['saving', 'saved']);
  });

  it('without a connection: «только на этом компьютере», retried by timer until it is sent', async () => {
    api.offline = true;
    session.schedule(titled('без сети'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(statuses).toEqual(['saving', 'offline']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.calls).toHaveLength(2);
    // More edits while offline do not pretend to be saving to the server.
    session.schedule(titled('ещё без сети'));
    expect(statuses).toEqual(['saving', 'offline']);
    api.offline = false;
    await vi.advanceTimersByTimeAsync(1500);
    expect(statuses).toEqual(['saving', 'offline', 'saved']);
    expect(api.docs.get('d1')?.doc.title).toBe('ещё без сети');
  });

  it('retryNow (the browser is online again) sends without waiting for the timer', async () => {
    api.offline = true;
    session.schedule(titled('без сети'));
    await vi.advanceTimersByTimeAsync(1500);
    api.offline = false;
    session.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe('saved');
    expect(api.docs.get('d1')?.doc.title).toBe('без сети');
  });

  it('a conflict: status, the callback with the copy, and later saves go to the copy', async () => {
    api.serverEdit('d1', titled('чужая правка'));
    session.schedule(titled('моя правка'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(statuses).toEqual(['saving', 'conflict']);
    expect(conflicts).toEqual([
      { kind: 'conflict', from: 'd1', id: 'copy1', title: 'моя правка (копия)' },
    ]);
    expect(session.id).toBe('copy1');
    session.schedule(titled('моя правка (копия), дальше'));
    await vi.advanceTimersByTimeAsync(1500);
    expect(statuses.at(-1)).toBe('saved');
    expect(api.docs.get('copy1')?.doc.title).toBe('моя правка (копия), дальше');
    expect(api.docs.get('d1')?.doc.title).toBe('чужая правка');
  });

  it('a change made while the answer is on its way: no «Сохранено» until it is sent too', async () => {
    session.schedule(titled('первая'));
    const saveDocument = api.saveDocument.bind(api);
    api.saveDocument = async (id, revision, doc) => {
      const meta = await saveDocument(id, revision, doc);
      // The answer is slow; the author goes on working.
      await new Promise((r) => setTimeout(r, 300));
      return meta;
    };
    await vi.advanceTimersByTimeAsync(1500);
    await vi.advanceTimersByTimeAsync(290);
    session.schedule(titled('вторая'));
    await vi.advanceTimersByTimeAsync(20);
    expect(api.docs.get('d1')?.doc.title).toBe('первая');
    expect(statuses).toEqual(['saving']);
    api.saveDocument = saveDocument;
    await vi.advanceTimersByTimeAsync(1500);
    expect(api.docs.get('d1')?.doc.title).toBe('вторая');
    expect(statuses).toEqual(['saving', 'saved']);
  });

  it('a refusal of the server: the error goes to the page, the change waits, no retry by timer', async () => {
    const refusals: unknown[] = [];
    session.dispose();
    session = new DocSession(engine, 'd1', {
      onStatus: (s) => statuses.push(s),
      onConflict: (r) => conflicts.push(r),
      onRefused: (e) => refusals.push(e),
    });
    api.refuseWith = new ApiError(400, 'title-too-long');
    session.schedule(titled('длинное'));
    await session.flush();
    expect(statuses).toEqual(['saving', 'error']);
    expect(refusals).toMatchObject([{ code: 'title-too-long' }]);
    expect(conflicts).toEqual([]);
    expect(cache.entries.get('d1')).toMatchObject({ dirty: true, doc: { title: 'длинное' } });
    // Nothing is sent again until the next change.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.calls).toEqual(['save d1 @1']);
    api.refuseWith = undefined;
    session.schedule(titled('короткое'));
    await session.flush();
    expect(api.docs.get('d1')?.doc.title).toBe('короткое');
    expect(statuses).toEqual(['saving', 'error', 'saving', 'saved']);
  });

  it('start reports how the document was opened', () => {
    session.start({ offline: false, dirty: false });
    session.start({ offline: true, dirty: false });
    expect(statuses).toEqual(['saved', 'offline']);
  });

  it('start with unsent changes sends them', async () => {
    await engine.saveLocal('d1', titled('с прошлого раза'));
    session.start({ offline: false, dirty: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.docs.get('d1')?.doc.title).toBe('с прошлого раза');
    expect(statuses).toEqual(['saved']);
  });
});

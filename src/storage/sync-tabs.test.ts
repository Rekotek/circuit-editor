import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Doc } from '../model/document.ts';
import { FakeApi } from '../test-support/fake-api.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { MemoryCache, type CacheEntry } from './cache.ts';
import { queueLock, type Lock } from './locks.ts';
import { SyncEngine } from './sync.ts';

/**
 * Several tabs of one browser: every tab has an engine of its own, the cache (IndexedDB) and
 * the lock (Web Locks) are shared.
 */
const titled = (title: string): Doc => ({ ...circuitDoc(), title });

/** Answers later, like IndexedDB, and gives out clones, never the object that was put. */
class SharedCache extends MemoryCache {
  /** Called after an entry was read and before the reader has it. */
  afterGet: (() => void) | undefined;
  /** The next write takes this long. */
  slowPut = 0;
  private tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  override async get(id: string): Promise<CacheEntry | null> {
    await this.tick();
    const entry = structuredClone(await super.get(id));
    this.afterGet?.();
    await this.tick();
    return entry;
  }
  override async put(entry: CacheEntry): Promise<void> {
    const ms = this.slowPut;
    this.slowPut = 0;
    await new Promise((resolve) => setTimeout(resolve, ms));
    return super.put(structuredClone(entry));
  }
  override async delete(id: string): Promise<void> {
    await this.tick();
    return super.delete(id);
  }
}

describe('one schematic in several tabs of one browser', () => {
  let api: FakeApi;
  let cache: SharedCache;
  let lock: Lock;
  let ids: number;
  const tab = () =>
    new SyncEngine(api, cache, {
      newId: () => `copy${++ids}`,
      copyTitle: (title) => `${title} (копия)`,
      lock,
    });
  const titles = () => [...api.docs.values()].map((d) => d.doc.title).sort();

  beforeEach(async () => {
    api = new FakeApi();
    cache = new SharedCache();
    lock = queueLock();
    ids = 0;
    await api.createDocument('d1', titled('Исходная'), 'theme-1');
  });

  it("a change does not replace another tab's unsent change: it becomes a copy, and is told", async () => {
    const a = tab();
    const b = tab();
    await a.open('d1');
    await b.open('d1');
    await a.saveLocal('d1', titled('A'));
    await b.saveLocal('d1', titled('B'));
    expect(b.hasUnreported()).toBe(true);
    const told = await b.push('d1');
    expect(told).toEqual({ kind: 'conflict', from: 'd1', id: 'copy1', title: 'B (копия)' });
    // The editor shows it itself: nothing is left for the list.
    b.acknowledge(told);
    expect(b.hasUnreported()).toBe(false);
    expect(await a.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.docs.get('d1')?.doc.title).toBe('A');
    expect(api.docs.get('copy1')).toMatchObject({
      doc: { title: 'B (копия)' },
      meta: { themeId: 'theme-1' },
    });
    // Both go on, each in its own schematic, without another copy.
    await a.saveLocal('d1', titled('A2'));
    await b.saveLocal('copy1', titled('B2'));
    await b.saveLocal('copy1', titled('B3'));
    expect(await a.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(await b.push('copy1')).toEqual({ kind: 'saved', pending: false });
    expect(titles()).toEqual(['A2', 'B3']);
  });

  it('many changes in a row in one tab, sent or not, never make a copy', async () => {
    const a = tab();
    await a.open('d1');
    for (let i = 0; i < 6; i++) {
      await a.saveLocal('d1', titled(`A${i}`));
      if (i % 3 === 2) await a.push('d1');
    }
    expect(titles()).toEqual(['A5']);
  });

  it('a change made while another tab reads the cache on opening is not overwritten', async () => {
    const a = tab();
    const b = tab();
    await a.open('d1');
    let reads = 0;
    let saving: Promise<void> | undefined;
    cache.afterGet = () => {
      // The second read of `open` is the one its write follows. Not awaited: with a shared
      // lock the change has to wait for the opening to finish.
      if (++reads !== 2) return;
      cache.slowPut = 20;
      saving = a.saveLocal('d1', titled('A'));
    };
    await b.open('d1');
    cache.afterGet = undefined;
    expect(saving).toBeDefined();
    await saving;
    expect(await a.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(titles()).toEqual(['A']);
  });

  it('the change of a stale tab sent by a fresh one goes out on its own revision', async () => {
    const a = tab();
    const b = tab();
    await a.open('d1');
    await b.open('d1');
    await a.saveLocal('d1', titled('A'));
    await a.push('d1');
    await b.saveLocal('d1', titled('B'));
    await a.pushAll();
    await b.push('d1');
    expect(titles()).toEqual(['A', 'B (копия)']);
  });

  it("sending another tab's change does not make this tab's copy a fresh one", async () => {
    const a = tab();
    const b = tab();
    await a.open('d1');
    await b.open('d1');
    await a.saveLocal('d1', titled('A'));
    await b.pushAll();
    // B still shows the document without A's change.
    await b.saveLocal('d1', titled('B'));
    expect(await b.push('d1')).toMatchObject({ kind: 'conflict' });
    expect(titles()).toEqual(['A', 'B (копия)']);
  });

  it("the editor does not follow a conflict of another tab's change", async () => {
    const a = tab();
    const b = tab();
    await a.open('d1');
    await b.open('d1');
    api.serverEdit('d1', titled('Чужая'));
    await a.saveLocal('d1', titled('A'));
    expect(await b.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(await a.push('d1')).toMatchObject({ kind: 'conflict', from: 'd1' });
    expect(titles()).toEqual(['A (копия)', 'Чужая']);
  });

  it('an unsent change opened in a second tab and sent by the first: no copy', async () => {
    const a = tab();
    await a.open('d1');
    await a.saveLocal('d1', titled('A'));
    const b = tab();
    expect(await b.open('d1')).toMatchObject({ doc: { title: 'A' }, dirty: true });
    await a.push('d1');
    await b.saveLocal('d1', titled('A, B'));
    expect(await b.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(titles()).toEqual(['A, B']);
  });

  it('the answer to an opening that is older than what another tab has saved: no copy', async () => {
    const a = tab();
    const b = tab();
    await a.open('d1');
    const getDocument = api.getDocument.bind(api);
    api.getDocument = async (id) => {
      const old = await getDocument(id);
      await a.saveLocal('d1', titled('A'));
      await a.push('d1');
      return old;
    };
    expect(await b.open('d1')).toMatchObject({ doc: { title: 'A' }, dirty: false });
    await b.saveLocal('d1', titled('A, B'));
    expect(await b.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(titles()).toEqual(['A, B']);
  });

  it('a server restored to an earlier revision is believed over the cache', async () => {
    const a = tab();
    await a.open('d1');
    await a.saveLocal('d1', titled('A'));
    await a.push('d1');
    const now = api.docs.get('d1')!;
    api.docs.set('d1', { doc: titled('Из копии'), meta: { ...now.meta, revision: 1 } });
    expect(await a.open('d1')).toMatchObject({ doc: { title: 'Из копии' }, dirty: false });
  });

  it("moved to a copy while its send of the other tab's change is on the way: that one is not touched", async () => {
    const a = tab();
    const b = tab();
    await a.open('d1');
    await a.saveLocal('d1', titled('A1'));
    await b.open('d1');
    const saveDocument = api.saveDocument.bind(api);
    let release = (): void => undefined;
    let ask = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const asked = new Promise<void>((resolve) => (ask = resolve));
    api.saveDocument = async (...args) => {
      api.saveDocument = saveDocument;
      ask();
      await held;
      return saveDocument(...args);
    };
    const sending = b.push('d1');
    await asked;
    api.serverEdit('d1', titled('Чужая'));
    await a.saveLocal('d1', titled('A2'));
    await b.saveLocal('d1', titled('B'));
    release();
    // The editor of B goes on in the copy of its own change, not in that of A's.
    const told = await sending;
    expect(told).toMatchObject({ kind: 'conflict', title: 'B (копия)' });
    b.acknowledge(told);
    expect(b.takeUnreported()).toMatchObject([{ kind: 'conflict', title: 'A2 (копия)' }]);
    await b.saveLocal((told as { id: string }).id, titled('B2'));
    await b.pushAll();
    expect(titles()).toEqual(['A2 (копия)', 'B2', 'Чужая']);
  });

  it.each([
    ['the change that waits', ['A']],
    ['a change sent before it', ['A', 'A2']],
  ])('a server restored to an earlier revision has %s: settled at once', async (_, changes) => {
    const a = tab();
    await a.open('d1');
    for (const t of ['x', 'y', 'z']) {
      await a.saveLocal('d1', titled(t));
      await a.push('d1');
    }
    const [first, second] = changes;
    await a.saveLocal('d1', titled(first!));
    api.offline = true;
    await a.push('d1');
    if (second) await a.saveLocal('d1', titled(second));
    api.offline = false;
    const now = api.docs.get('d1')!;
    api.docs.set('d1', { doc: titled(first!), meta: { ...now.meta, revision: 2 } });
    api.calls.length = 0;
    expect(await a.push('d1')).toEqual({ kind: 'saved', pending: false });
    expect(api.calls.length).toBeLessThanOrEqual(2);
    expect(titles()).toEqual([second ?? first]);
  });

  it('the copy keeps its title when the editor changes it before it has heard of the conflict', async () => {
    const a = tab();
    const b = tab();
    await a.open('d1');
    await b.open('d1');
    await a.saveLocal('d1', titled('A'));
    await b.saveLocal('d1', { ...titled('Исходная'), subtitle: '1' });
    await b.saveLocal('d1', { ...titled('Исходная'), subtitle: '2' });
    await b.push('d1');
    expect(api.docs.get('copy1')?.doc).toMatchObject({
      title: 'Исходная (копия)',
      subtitle: '2',
    });
  });

  /**
   * Any order of events in three tabs. A change adds a mark to what the tab shows, so a mark is
   * lost exactly when no document has it any more.
   */
  it('no order of events loses a change', async () => {
    const action = fc.record({
      tab: fc.nat(2),
      kind: fc.constantFrom(
        'open',
        'edit',
        'edit',
        'edit',
        'push',
        'push',
        'pushAll',
        'reload',
        'server',
        'lose',
        'offline',
      ),
      /** Wait for it, or go on with the next event at once. */
      wait: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.array(action, { minLength: 4, maxLength: 25 }),
        fc.array(fc.nat(8), { minLength: 1, maxLength: 12 }),
        async (actions, delays) => {
          api = new FakeApi();
          cache = new SharedCache();
          lock = queueLock();
          ids = 0;
          await api.createDocument('d1', { ...circuitDoc(), title: 't', subtitle: '' }, null);
          // The network takes its time on the way there and on the way back.
          let request = 0;
          const travel = () =>
            new Promise<void>((resolve) => setTimeout(resolve, delays[request++ % delays.length]));
          const slow =
            <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
            async (...args: A): Promise<R> => {
              await travel();
              try {
                return await call(...args);
              } finally {
                await travel();
              }
            };
          api.getDocument = slow(api.getDocument.bind(api));
          api.createDocument = slow(api.createDocument.bind(api));
          api.saveDocument = slow(api.saveDocument.bind(api));
          interface Tab {
            engine: SyncEngine;
            id: string;
            shown: Doc | null;
            chain: Promise<unknown>;
          }
          const fresh = (): Tab => ({
            engine: tab(),
            id: 'd1',
            shown: null,
            chain: Promise.resolve(),
          });
          const tabs = [fresh(), fresh(), fresh()];
          const marks: string[] = [];
          const mark = (doc: Doc): Doc => {
            const m = `<${marks.length}>`;
            marks.push(m);
            return { ...doc, subtitle: doc.subtitle + m };
          };
          const running: Promise<unknown>[] = [];
          for (const { tab: n, kind, wait } of actions) {
            const t = tabs[n]!;
            const run = async (): Promise<void> => {
              if (kind === 'open') {
                // The way of the editor: it opens the document of its address once more.
                const opened = await t.engine.open(t.id).catch(() => null);
                t.shown = opened?.doc ?? null;
              } else if (kind === 'edit') {
                if (!t.shown) return;
                t.shown = mark(t.shown);
                await t.engine.saveLocal(t.id, t.shown);
              } else if (kind === 'push') {
                const r = await t.engine.push(t.id);
                if (r.kind === 'conflict') t.id = r.id;
              } else if (kind === 'pushAll') {
                await t.engine.pushAll();
              }
            };
            if (kind === 'server') {
              const cur = api.docs.get('d1')!;
              api.serverEdit('d1', mark(cur.doc));
            } else if (kind === 'lose') api.loseNextAnswer = true;
            else if (kind === 'offline') api.offline = !api.offline;
            else if (kind === 'reload') {
              await t.chain;
              tabs[n] = fresh();
            } else {
              // An editor does one thing after another; a send of it runs beside its changes.
              const beside = kind === 'push' || kind === 'pushAll';
              const p = t.chain.then(() => {
                const done = run();
                running.push(done);
                return beside ? undefined : done;
              });
              t.chain = p;
              if (wait) await p;
            }
          }
          await Promise.all(tabs.map((t) => t.chain));
          await Promise.all(running);
          api.offline = false;
          api.loseNextAnswer = false;
          for (let i = 0; i < 3; i++) await tab().pushAll();
          const kept = [...api.docs.values()].map((d) => d.doc.subtitle).join('|');
          expect(marks.filter((m) => !kept.includes(m))).toEqual([]);
          expect([...cache.entries.values()].filter((e) => e.dirty)).toEqual([]);
        },
      ),
      { numRuns: Number(process.env.SYNC_RUNS ?? 150) },
    );
  }, 60_000);
});

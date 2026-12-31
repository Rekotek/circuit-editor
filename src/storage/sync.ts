import { nanoid } from 'nanoid';
import type { Doc } from '../model/document.ts';
import { ApiError, isUnreachable, type Api } from './api.ts';
import type { CacheEntry, DocCache } from './cache.ts';
import { docMetaSchema, validDocument, type DocMeta } from './contract.ts';
import { queueLock, type Lock } from './locks.ts';

/** Outcome of sending one document to the server. */
export type PushResult =
  /** The server has it. `pending`: a newer local change arrived meanwhile and still waits. */
  | { readonly kind: 'saved'; readonly pending: boolean }
  /** No connection: the change stays in the cache and is sent later. */
  | { readonly kind: 'offline' }
  /**
   * The server copy had moved on (or was deleted): the local version now lives as a new
   * document `id` with the title `title`; the server copy of `from` is untouched (ADR-008).
   */
  | {
      readonly kind: 'conflict';
      readonly from: string;
      readonly id: string;
      readonly title: string;
    }
  /** The server refused the document for another reason. */
  | { readonly kind: 'error'; readonly id: string; readonly error: unknown };

/** Results the author has to be told about. */
export type Reportable = Extract<PushResult, { kind: 'conflict' | 'error' }>;

export interface Opened {
  readonly doc: Doc;
  /** True when the document came from the cache because the server was not reachable. */
  readonly offline: boolean;
  /** True when local changes still have to be sent. */
  readonly dirty: boolean;
}

export interface SyncOptions {
  readonly newId: () => string;
  /** Title of the copy made on a conflict: «<название> (копия, <дата>)». */
  readonly copyTitle: (title: string, at: Date) => string;
  readonly now?: () => Date;
  /**
   * Held while one cache entry is read and written, never across the network. Tabs that share
   * the cache must share the lock; without it, the engine is alone with its cache.
   */
  readonly lock?: Lock;
}

/** What the editor of this tab shows of a document. */
interface View {
  /** The server revision it is based on; null: not on the server. */
  readonly base: number | null;
  /** The cache entry it was opened from or written to last (`CacheEntry.version`, `.chain`). */
  readonly version: string | undefined;
  readonly chain: string | undefined;
}

type Conflict = Extract<PushResult, { kind: 'conflict' }>;

/** Where changes addressed to a document go after it became a copy. */
interface Moved {
  readonly id: string;
  /** The title before the move and that of the copy. */
  readonly was: string;
  readonly title: string;
}

/**
 * The server copy moved on, is gone, or its id is taken: the local version becomes a copy.
 * Only these: any other refusal (a limit of ADR-047, a document too large) would be refused
 * for the copy as well, and for the copy of the copy — it is an error, and the change waits.
 */
const isConflict = (e: unknown): e is ApiError =>
  e instanceof ApiError &&
  (e.status === 404 || (e.status === 409 && (e.code === 'conflict' || e.code === 'id-taken')));

const same = (a: Doc, b: Doc): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

const viewOf = (entry: CacheEntry): View => ({
  base: entry.base,
  version: entry.version,
  chain: entry.dirty ? entry.chain : undefined,
});

/** Is the change that waits in the cache still the one that was sent, or made on top of it? */
const sameChain = (current: CacheEntry, sent: CacheEntry): boolean =>
  current.dirty && current.chain === sent.chain;

/** How many unanswered sends of one document are remembered. */
const SENT_KEPT = 4;

/**
 * The server is the source of truth, the cache holds what was read and what waits to be sent.
 * A local change is never dropped and never overwrites a newer server copy.
 *
 * One engine serves one tab. The tabs of a browser share the cache, and the entry of a document
 * has room for one unsent change. What the editor of this tab shows is remembered here (`views`):
 * a change made from anything else than the unsent one in the cache becomes a copy at once, and
 * a change made from an older revision goes out with that revision and gets its conflict.
 */
export class SyncEngine {
  /** Pushes of one document run one after another (the network is inside). */
  private readonly pushes = queueLock();
  private readonly lock: Lock;
  private readonly views = new Map<string, View>();
  /** Documents that became a copy on a conflict: old id → the copy. */
  private readonly moved = new Map<string, Moved>();
  /** The conflict that moved each of them, for a caller that still holds the old id. */
  private readonly conflicts = new Map<string, Conflict>();
  /** The latest opening of each document: the answer to an earlier one comes too late. */
  private readonly openings = new Map<string, number>();
  private unreported: Reportable[] = [];

  constructor(
    private readonly api: Api,
    private readonly cache: DocCache,
    private readonly opts: SyncOptions,
  ) {
    this.lock = opts.lock ?? queueLock();
  }

  /** Read and change the cache entry of `id` with nothing in between. */
  private exclusive<T>(id: string, fn: (entry: CacheEntry | null) => Promise<T>): Promise<T> {
    return this.lock(id, async () => fn(await this.cache.get(id)));
  }

  /** The same for a caller that may still hold the old id: follows it to the conflict copy. */
  private mutate<T>(
    id: string,
    fn: (id: string, entry: CacheEntry | null) => Promise<T>,
  ): Promise<T> {
    return this.lock(id, async () => {
      const target = this.moved.get(id);
      if (target !== undefined) return this.mutate(target.id, fn);
      return fn(id, await this.cache.get(id));
    });
  }

  /** The editor of this tab now shows this entry. */
  private show(entry: CacheEntry): void {
    this.views.set(entry.id, viewOf(entry));
  }

  private baseOf(id: string, entry: CacheEntry | null): number | null {
    const view = this.views.get(id);
    // Written by this tab, then perhaps sent by another one (the list page sends whatever
    // waits): the entry knows the revision that tab got back.
    if (!view || (entry && entry.version === view.version)) return entry?.base ?? null;
    return view.base;
  }

  /** A new document that exists only here until it is pushed. Returns its id. */
  async createLocal(
    doc: Doc,
    themeId: string | null = null,
    id = this.opts.newId(),
  ): Promise<string> {
    const entry: CacheEntry = {
      id,
      doc,
      meta: null,
      base: null,
      themeId,
      dirty: true,
      version: nanoid(),
      chain: nanoid(),
    };
    await this.cache.put(entry);
    this.show(entry);
    return id;
  }

  /**
   * A change of an editor that has not heard yet that its document became a copy still has the
   * old title: the copy keeps its own.
   */
  private retitled(id: string, changed: Doc): Doc {
    let doc = changed;
    for (let to = this.moved.get(id); to; to = this.moved.get(to.id)) {
      if (doc.title === to.was) doc = { ...doc, title: to.title };
    }
    return doc;
  }

  /** Record a change; `push` sends it. */
  saveLocal(id: string, changed: Doc): Promise<void> {
    return this.mutate(id, async (target, entry) => {
      const doc = this.retitled(id, changed);
      if (entry?.dirty && entry.version !== this.views.get(target)?.version) {
        // Another tab's change waits here, and this one was not made on top of it. Neither may
        // replace the other: this one goes on as a copy, as after a conflict with the server.
        const [conflict, copy] = await this.putCopy(target, { ...entry, doc });
        this.follow(conflict, doc.title, viewOf(copy));
        this.reported(conflict);
        return;
      }
      const next: CacheEntry = {
        id: target,
        doc,
        meta: entry?.meta ?? null,
        base: this.baseOf(target, entry),
        themeId: entry?.themeId ?? null,
        dirty: true,
        version: nanoid(),
        // An entry of the time before chains goes on without one until it is sent.
        ...(entry?.dirty ? { chain: entry.chain } : { chain: nanoid() }),
        ...(entry?.sent ? { sent: entry.sent } : {}),
      };
      await this.cache.put(next);
      this.show(next);
    });
  }

  /**
   * Open a document: unsent local changes win over the server copy (push settles them),
   * otherwise the server copy, otherwise the cached one. Null: there is no such document.
   */
  async open(id: string): Promise<Opened | null> {
    const opening = (this.openings.get(id) ?? 0) + 1;
    this.openings.set(id, opening);
    // An opening the author has left still gets its answer; by then the document may be open
    // again, and what it is edited from must not change under the editor.
    const latest = () => this.openings.get(id) === opening;
    // With nothing in between: a send of the same document may be under way, and it moves the
    // entry to a copy or confirms it. The send itself is not waited for: it may hang.
    const entry = await this.exclusive(id, (cached) => {
      // Opened again after it became a copy on a conflict: this is the original once more.
      this.moved.delete(id);
      this.conflicts.delete(id);
      this.views.delete(id);
      if (cached) this.show(cached);
      return Promise.resolve(cached);
    });
    if (entry?.dirty) return { doc: entry.doc, offline: false, dirty: true };
    try {
      const { meta, doc } = await this.api.getDocument(id);
      return await this.exclusive(id, async (current) => {
        const read = { doc, offline: false, dirty: false };
        if (!latest()) return read;
        // It may have become a copy while the answer was on its way: this is the original.
        this.moved.delete(id);
        this.conflicts.delete(id);
        // A change made meanwhile (in another tab) wins, as above, on the revision it was made
        // from; so does one that has been sent since the server gave this answer. (Without a
        // change meanwhile the server is right: it may have been restored to an older revision.)
        const newer =
          current !== null && current.base !== entry?.base && (current.base ?? 0) > meta.revision;
        if (current && (current.dirty || newer)) {
          this.show(current);
          return { doc: current.doc, offline: false, dirty: current.dirty };
        }
        const next: CacheEntry = {
          id,
          doc,
          meta,
          base: meta.revision,
          themeId: meta.themeId,
          dirty: false,
          // The same revision is the same document: a tab that shows it still does.
          version:
            current?.base === meta.revision && current.version !== undefined
              ? current.version
              : nanoid(),
        };
        await this.cache.put(next);
        this.show(next);
        return read;
      });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        return this.exclusive(id, async (current) => {
          if (current?.dirty) {
            // A change that waits is kept: sending it makes a copy.
            if (latest()) this.show(current);
            return { doc: current.doc, offline: false, dirty: true };
          }
          if (latest()) await this.cache.delete(id);
          return null;
        });
      }
      if (isUnreachable(e) && entry) {
        return this.exclusive(id, (current) => {
          // Another tab may have written while the server was asked.
          const kept = current ?? entry;
          if (latest()) this.show(kept);
          return Promise.resolve({ doc: kept.doc, offline: !kept.dirty, dirty: kept.dirty });
        });
      }
      throw e;
    }
  }

  /** Send the change of this tab that waits. */
  push(id: string): Promise<PushResult> {
    return this.pushes(id, async () => {
      // Whoever still pushes the old id has not heard that the document became a copy.
      const earlier = this.conflicts.get(id);
      if (earlier) {
        // Made without a request (another tab's change was in the way), it is not sent yet.
        await this.push(earlier.id);
        return earlier;
      }
      return this.reported(await this.pushNow(id, false));
    });
  }

  private reported(result: PushResult): PushResult {
    if (
      (result.kind === 'conflict' || result.kind === 'error') &&
      !this.unreported.includes(result)
    )
      this.unreported.push(result);
    return result;
  }

  /** The theme of a document as this computer knows it (null: «Без темы» or nothing cached). */
  themeOf(id: string): Promise<string | null> {
    return this.mutate(id, (_target, entry) => Promise.resolve(entry?.themeId ?? null));
  }

  /**
   * Put a document into theme `themeId` (null: «Без темы»). Not an edit: no new revision.
   * A document the server does not have yet keeps the theme for its first send. Runs in the
   * queue of the document's sends, so it never overtakes a create that is on its way.
   * Rejects (OfflineError, ApiError) when the server has the document and refused or was not reached.
   */
  setTheme(id: string, themeId: string | null): Promise<void> {
    return this.pushes(id, async () => {
      const { target, local } = await this.mutate(id, async (target, entry) => {
        if (!entry) return { target, local: false };
        const local = this.baseOf(target, entry) === null;
        if (local) await this.cache.put({ ...entry, id: target, themeId });
        return { target, local };
      });
      let meta: DocMeta;
      try {
        meta = await this.api.moveDocument(target, themeId);
      } catch (e) {
        // Not on the server (or no connection): the cache keeps the theme for the first send.
        if (local && (isUnreachable(e) || (e instanceof ApiError && e.status === 404))) return;
        throw e;
      }
      await this.mutate(target, async (t, entry) => {
        if (entry) await this.cache.put({ ...entry, id: t, meta, themeId });
      });
    });
  }

  /** Send everything that waits: changes made without a connection or before the tab was closed. */
  async pushAll(): Promise<PushResult[]> {
    const results: PushResult[] = [];
    for (const entry of await this.cache.all()) {
      if (!entry.dirty) continue;
      // Whatever waits under this id, also a change another tab made after the document
      // became a copy here.
      results.push(
        await this.pushes(entry.id, async () => this.reported(await this.pushNow(entry.id, true))),
      );
    }
    return results;
  }

  /** Is there a conflict or a refusal nobody has shown yet? */
  hasUnreported(): boolean {
    return this.unreported.length > 0;
  }

  /** Conflicts and refusals nobody has shown to the author yet; the list is emptied. */
  takeUnreported(): Reportable[] {
    const list = this.unreported;
    this.unreported = [];
    return list;
  }

  /** The editor showed this result itself. */
  acknowledge(result: PushResult): void {
    this.unreported = this.unreported.filter((r) => r !== result);
  }

  /** `any`: also a change this tab's editor has nothing to do with. */
  private async pushNow(id: string, any: boolean): Promise<PushResult> {
    const entry = await this.cache.get(id);
    if (!entry?.dirty) return { kind: 'saved', pending: false };
    // Another tab's change: that tab sends it (or the list page does), and hears of a conflict.
    const view = this.views.get(id);
    if (!any && view && view.chain !== entry.chain) return { kind: 'saved', pending: false };
    try {
      // The revision the change was made from, whichever tab made it.
      const meta =
        entry.base === null
          ? await this.api.createDocument(id, entry.doc, entry.themeId)
          : await this.api.saveDocument(id, entry.base, entry.doc);
      return await this.confirmed(entry, entry.doc, meta);
    } catch (e) {
      if (isUnreachable(e)) {
        // The request may have reached the server: remember what was sent.
        await this.exclusive(id, async (current) => {
          if (!current || !sameChain(current, entry)) return;
          const before = (current.sent ?? []).filter((d) => !same(d, entry.doc));
          const sent = [...before, entry.doc].slice(-SENT_KEPT);
          await this.cache.put({ ...current, sent });
        });
        return { kind: 'offline' };
      }
      if (isConflict(e)) {
        const theirs = this.serverVersion(e);
        // The server has exactly what we are sending: the save had landed, its answer was lost.
        if (theirs && same(theirs.doc, entry.doc))
          return await this.confirmed(entry, entry.doc, theirs.meta);
        // The server has what we sent before the latest change: also our own save. Go on from it.
        const ours = theirs && entry.sent?.find((d) => same(theirs.doc, d));
        if (theirs && ours) {
          await this.confirmed(entry, ours, theirs.meta);
          return this.pushNow(id, any);
        }
        return await this.keepAsCopy(entry);
      }
      return { kind: 'error', id, error: e };
    }
  }

  private serverVersion(e: ApiError): { doc: Doc; meta: DocMeta } | null {
    if (e.code !== 'conflict') return null;
    const meta = docMetaSchema.safeParse(e.payload.meta);
    if (!meta.success) return null;
    try {
      return { doc: validDocument(e.payload.body), meta: meta.data };
    } catch {
      return null;
    }
  }

  /**
   * The server took `sent` as `meta.revision`; `entry` is what the cache had then. Changes made
   * meanwhile stay queued on top of it.
   */
  private confirmed(entry: CacheEntry, sent: Doc, meta: DocMeta): Promise<PushResult> {
    const { id } = entry;
    return this.exclusive(id, async (current) => {
      const view = this.views.get(id);
      // The editor shows exactly what was sent, whoever has written to the cache since.
      if (view && view.version === entry.version && sent === entry.doc)
        this.views.set(id, { ...view, base: meta.revision });
      // Another tab has sent this change as well and its answer came first (or it was moved to
      // a copy, or deleted): what the cache has now is not for this answer to change.
      if (!current || !sameChain(current, entry) || current.base !== entry.base)
        return { kind: 'saved', pending: current?.dirty === true && this.shows(current) };
      const pending = !same(current.doc, sent);
      const next: CacheEntry = {
        id,
        doc: current.doc,
        meta,
        base: meta.revision,
        themeId: meta.themeId,
        dirty: pending,
        version: current.version,
        ...(pending ? { chain: current.chain } : {}),
      };
      await this.cache.put(next);
      if (this.shows(current)) this.show(next);
      return { kind: 'saved', pending };
    });
  }

  /** Does the editor of this tab show this very entry? */
  private shows(entry: CacheEntry): boolean {
    const view = this.views.get(entry.id);
    return view !== undefined && view.version === entry.version;
  }

  /** A copy of `entry` in the cache, not sent yet. */
  private async putCopy(from: string, entry: CacheEntry): Promise<[Conflict, CacheEntry]> {
    const id = this.opts.newId();
    const title = this.opts.copyTitle(entry.doc.title, (this.opts.now ?? (() => new Date()))());
    const copy: CacheEntry = {
      id,
      doc: { ...entry.doc, title },
      meta: null,
      base: null,
      themeId: entry.meta?.themeId ?? entry.themeId,
      dirty: true,
      version: nanoid(),
      chain: nanoid(),
    };
    await this.cache.put(copy);
    return [{ kind: 'conflict', from, id, title }, copy];
  }

  /**
   * The editor of this tab goes on in the copy: from here on, the changes it addresses to the
   * old document go there. Recorded under the lock on the document and not after the copy is
   * sent: the original may be opened again by then.
   */
  private follow(conflict: Conflict, was: string, view: View): void {
    const { from, id, title } = conflict;
    this.moved.set(from, { id, was, title });
    this.conflicts.set(from, conflict);
    this.views.delete(from);
    this.views.set(id, view);
  }

  private async keepAsCopy(entry: CacheEntry): Promise<PushResult> {
    const from = entry.id;
    const { made, told } = await this.exclusive(from, async (current) => {
      const view = this.views.get(from);
      // Changes made since go along, and the original leaves the cache. Not so when another tab
      // has settled `entry` and the cache now has something else.
      const goes = current?.dirty && (sameChain(current, entry) || this.shows(current));
      const latest = goes ? current : entry;
      const [made, copy] = await this.putCopy(from, latest);
      // The editor has gone on in a copy of its own change while this one was on its way: this
      // is another tab's, the editor must not get into it. The list tells about it.
      const earlier = this.conflicts.get(from);
      if (!earlier) {
        // The editor may show less than the copy has (another tab went on from its change):
        // then its next change must not replace the copy.
        const behind = view !== undefined && view.version !== latest.version;
        this.follow(made, latest.doc.title, behind ? { ...view, base: null } : viewOf(copy));
      }
      if (goes) await this.cache.delete(from);
      return { made, told: earlier ?? made };
    });
    if (told !== made) this.reported(made);
    // Best effort: without a connection the copy waits in the cache like any new document.
    await this.pushes(made.id, async () => this.reported(await this.pushNow(made.id, true)));
    return told;
  }
}

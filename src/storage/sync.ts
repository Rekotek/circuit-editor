import type { Doc } from '../model/document.ts';
import { ApiError, isUnreachable, type Api } from './api.ts';
import type { CacheEntry, DocCache } from './cache.ts';
import { docMetaSchema, validDocument, type DocMeta } from './contract.ts';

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

/** How many unanswered sends of one document are remembered. */
const SENT_KEPT = 4;

/**
 * The server is the source of truth, the cache holds what was read and what waits to be sent.
 * A local change is never dropped and never overwrites a newer server copy.
 *
 * One engine serves one tab. The revision a document is edited from is remembered per tab
 * (`bases`) and written into the cache together with every change: two tabs on one document
 * share the cache, and the tab with the stale copy must still send its own stale revision.
 */
export class SyncEngine {
  /** Pushes of one document run one after another (the network is inside). */
  private readonly pushes = new Map<string, Promise<unknown>>();
  /** Read-modify-write of one cache entry runs one after another (never across the network). */
  private readonly locks = new Map<string, Promise<unknown>>();
  /** Server revision this tab's copy of a document is based on; null: not on the server. */
  private readonly bases = new Map<string, number | null>();
  /** Documents that became a copy on a conflict: old id → id of the copy. */
  private readonly moved = new Map<string, string>();
  /** The conflict that moved each of them, for a caller that still holds the old id. */
  private readonly conflicts = new Map<string, Extract<PushResult, { kind: 'conflict' }>>();
  /** What this tab wrote last for each document: tells its own change from another tab's. */
  private readonly written = new Map<string, Doc>();
  /** The latest opening of each document: the answer to an earlier one comes too late. */
  private readonly openings = new Map<string, number>();
  private unreported: Reportable[] = [];

  constructor(
    private readonly api: Api,
    private readonly cache: DocCache,
    private readonly opts: SyncOptions,
  ) {}

  private queue<T>(
    chains: Map<string, Promise<unknown>>,
    id: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const run = (chains.get(id) ?? Promise.resolve()).then(fn);
    const settled = run.catch(() => undefined);
    chains.set(id, settled);
    void settled.then(() => {
      if (chains.get(id) === settled) chains.delete(id);
    });
    return run;
  }

  /** Change the cache entry of `id` (following it to its conflict copy) with nothing in between. */
  private mutate<T>(
    id: string,
    fn: (id: string, entry: CacheEntry | null) => Promise<T>,
  ): Promise<T> {
    return this.queue(this.locks, id, async () => {
      const target = this.moved.get(id);
      if (target !== undefined) return this.mutate(target, fn);
      return fn(id, await this.cache.get(id));
    });
  }

  private baseOf(id: string, entry: CacheEntry | null): number | null {
    const known = this.bases.get(id);
    return known !== undefined ? known : (entry?.base ?? null);
  }

  /** A new document that exists only here until it is pushed. Returns its id. */
  async createLocal(
    doc: Doc,
    themeId: string | null = null,
    id = this.opts.newId(),
  ): Promise<string> {
    this.bases.set(id, null);
    await this.cache.put({ id, doc, meta: null, base: null, themeId, dirty: true });
    return id;
  }

  /** Record a change; `push` sends it. */
  saveLocal(id: string, doc: Doc): Promise<void> {
    return this.mutate(id, async (target, entry) => {
      // Another tab (the list page sends whatever waits) has sent this tab's last change:
      // the document here is now based on the revision that tab got back.
      const last = this.written.get(target);
      if (entry && !entry.dirty && last && same(entry.doc, last))
        this.bases.set(target, entry.base);
      await this.cache.put({
        id: target,
        doc,
        meta: entry?.meta ?? null,
        base: this.baseOf(target, entry),
        themeId: entry?.themeId ?? null,
        dirty: true,
        ...(entry?.sent ? { sent: entry.sent } : {}),
      });
      this.written.set(target, doc);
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
    const entry = await this.queue(this.locks, id, async () => {
      // Opened again after it became a copy on a conflict: this is the original once more.
      this.moved.delete(id);
      this.conflicts.delete(id);
      this.written.delete(id);
      const cached = await this.cache.get(id);
      if (cached?.dirty) this.bases.set(id, cached.base);
      return cached;
    });
    if (entry?.dirty) return { doc: entry.doc, offline: false, dirty: true };
    try {
      const { meta, doc } = await this.api.getDocument(id);
      return await this.queue(this.locks, id, async () => {
        const read = { doc, offline: false, dirty: false };
        if (!latest()) return read;
        // It may have become a copy while the answer was on its way: this is the original.
        this.moved.delete(id);
        this.conflicts.delete(id);
        // A change made meanwhile (in another tab) wins, as above, on the revision it was made from.
        const current = await this.cache.get(id);
        if (current?.dirty) {
          this.bases.set(id, current.base);
          return { doc: current.doc, offline: false, dirty: true };
        }
        this.bases.set(id, meta.revision);
        await this.cache.put({
          id,
          doc,
          meta,
          base: meta.revision,
          themeId: meta.themeId,
          dirty: false,
        });
        return read;
      });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        return this.queue(this.locks, id, async () => {
          const current = await this.cache.get(id);
          if (current?.dirty) {
            // A change that waits is kept: sending it makes a copy.
            if (latest()) this.bases.set(id, current.base);
            return { doc: current.doc, offline: false, dirty: true };
          }
          if (latest()) await this.cache.delete(id);
          return null;
        });
      }
      if (isUnreachable(e) && entry) {
        if (latest()) this.bases.set(id, entry.base);
        return { doc: entry.doc, offline: true, dirty: false };
      }
      throw e;
    }
  }

  push(id: string): Promise<PushResult> {
    return this.queue(this.pushes, id, async () => {
      // Whoever still pushes the old id has not heard that the document became a copy.
      const earlier = this.conflicts.get(id);
      if (earlier) return earlier;
      const result = await this.pushNow(id);
      if (result.kind === 'conflict' || result.kind === 'error') this.unreported.push(result);
      return result;
    });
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
    return this.queue(this.pushes, id, async () => {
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
      if (entry.dirty) results.push(await this.push(entry.id));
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

  private async pushNow(id: string): Promise<PushResult> {
    const entry = await this.cache.get(id);
    if (!entry?.dirty) return { kind: 'saved', pending: false };
    const base = this.baseOf(id, entry);
    try {
      const meta =
        base === null
          ? await this.api.createDocument(id, entry.doc, entry.themeId)
          : await this.api.saveDocument(id, base, entry.doc);
      return await this.confirmed(id, entry.doc, meta);
    } catch (e) {
      if (isUnreachable(e)) {
        // The request may have reached the server: remember what was sent.
        await this.mutate(id, async (target, current) => {
          if (!current) return;
          const before = (current.sent ?? []).filter((d) => !same(d, entry.doc));
          const sent = [...before, entry.doc].slice(-SENT_KEPT);
          await this.cache.put({ ...current, id: target, sent });
        });
        return { kind: 'offline' };
      }
      if (isConflict(e)) {
        const theirs = this.serverVersion(e);
        // The server has exactly what we are sending: the save had landed, its answer was lost.
        if (theirs && same(theirs.doc, entry.doc))
          return await this.confirmed(id, entry.doc, theirs.meta);
        // The server has what we sent before the latest change: also our own save. Go on from it.
        const ours = theirs && entry.sent?.find((d) => same(theirs.doc, d));
        if (theirs && ours) {
          await this.confirmed(id, ours, theirs.meta);
          return this.pushNow(id);
        }
        return await this.keepAsCopy(id, entry);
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

  /** The server took `sent` as `meta.revision`. Changes made meanwhile stay queued on top of it. */
  private confirmed(id: string, sent: Doc, meta: DocMeta): Promise<PushResult> {
    return this.mutate(id, async (target, current) => {
      this.bases.set(target, meta.revision);
      const doc = current?.doc ?? sent;
      const pending = !same(doc, sent);
      await this.cache.put({
        id: target,
        doc,
        meta,
        base: meta.revision,
        themeId: meta.themeId,
        dirty: pending,
      });
      return { kind: 'saved', pending };
    });
  }

  private async keepAsCopy(from: string, entry: CacheEntry): Promise<PushResult> {
    const id = this.opts.newId();
    const conflict = await this.mutate(from, async (target, current) => {
      const latest = current ?? entry;
      const copyTitle = this.opts.copyTitle(
        latest.doc.title,
        (this.opts.now ?? (() => new Date()))(),
      );
      this.bases.set(id, null);
      await this.cache.put({
        id,
        doc: { ...latest.doc, title: copyTitle },
        meta: null,
        base: null,
        themeId: latest.meta?.themeId ?? latest.themeId,
        dirty: true,
      });
      await this.cache.delete(target);
      // From here on, changes addressed to the old document go into the copy.
      // Recorded here and not after the copy is sent: the original may be opened again by then.
      const result = { kind: 'conflict', from: target, id, title: copyTitle } as const;
      this.moved.set(target, id);
      this.conflicts.set(target, result);
      this.bases.delete(target);
      return result;
    });
    // Best effort: without a connection the copy waits in the cache like any new document.
    await this.push(id);
    return conflict;
  }
}

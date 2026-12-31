import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import type { Doc } from '../model/document.ts';
import { docMetaSchema, validDocument, type DocMeta } from './contract.ts';

/**
 * One document on this computer (ADR-008): the cache of the server copy and, while `dirty`,
 * the queue of what has not reached the server yet.
 */
export interface CacheEntry {
  readonly id: string;
  readonly doc: Doc;
  /** What the server said last (shown in the list without a connection); null: never sent. */
  readonly meta: DocMeta | null;
  /**
   * The server revision `doc` was made from, null for a document the server never had.
   * Written together with `doc` by the tab that made the change: a tab holding a stale copy
   * must send its own stale revision and get the conflict (ADR-008).
   */
  readonly base: number | null;
  /**
   * Versions that were sent while their answers never came (the latest few): the server may
   * have any of them. A later conflict against one of these is our own save, not somebody else's.
   */
  readonly sent?: readonly Doc[];
  /** Theme for a document that is not on the server yet. */
  readonly themeId: string | null;
  /** `doc` has changes the server has not confirmed. */
  readonly dirty: boolean;
  /**
   * A new one with every change of `doc`: a tab tells by it whether the entry still is what
   * its editor shows, or another tab has written since. (Contents are not compared: a document
   * read back may have its keys in another order.)
   */
  readonly version?: string;
  /**
   * The same for all changes made one on top of another since the entry was last confirmed;
   * none while it is clean. A late answer of the server is about its own chain only.
   */
  readonly chain?: string;
}

export interface DocCache {
  /** The entry, or null when there is none or it is not a valid document. */
  get(id: string): Promise<CacheEntry | null>;
  put(entry: CacheEntry): Promise<void>;
  delete(id: string): Promise<void>;
  all(): Promise<CacheEntry[]>;
}

/** For tests and for browsers without IndexedDB (private windows): lives as long as the page. */
export class MemoryCache implements DocCache {
  readonly entries = new Map<string, CacheEntry>();
  get(id: string): Promise<CacheEntry | null> {
    return Promise.resolve(this.entries.get(id) ?? null);
  }
  put(entry: CacheEntry): Promise<void> {
    this.entries.set(entry.id, entry);
    return Promise.resolve();
  }
  delete(id: string): Promise<void> {
    this.entries.delete(id);
    return Promise.resolve();
  }
  all(): Promise<CacheEntry[]> {
    return Promise.resolve([...this.entries.values()]);
  }
}

/**
 * The first cache while it works; after its first failure (IndexedDB closed to the page, as in
 * some private windows, or a full disk) the second one, for the rest of the page's life.
 * Saving to the server must go on even when nothing can be kept on this computer.
 *
 * The second one is kept up to date with all that this page has read and written: a change that
 * waits when the first one fails must still be sent, not taken for sent because it is not found.
 */
export class FallbackCache implements DocCache {
  private failed = false;

  constructor(
    private readonly primary: DocCache,
    private readonly fallback: DocCache,
  ) {}

  /** `mirror` repeats in the second cache what the first one has just done or answered. */
  private async run<T>(
    op: (cache: DocCache) => Promise<T>,
    mirror: (result: T) => Promise<unknown>,
  ): Promise<T> {
    if (this.failed) return op(this.fallback);
    let result: T;
    try {
      result = await op(this.primary);
    } catch (e) {
      if (!this.failed)
        console.warn(
          'The local cache failed; changes are kept in memory until the page is closed',
          e,
        );
      this.failed = true;
      return op(this.fallback);
    }
    await mirror(result);
    return result;
  }

  /** What was read before another call failed must not undo what was written since. */
  private async read(mirror: () => Promise<unknown>): Promise<void> {
    if (!this.failed) await mirror();
  }

  get(id: string): Promise<CacheEntry | null> {
    return this.run(
      (c) => c.get(id),
      (entry) => this.read(() => (entry ? this.fallback.put(entry) : this.fallback.delete(id))),
    );
  }
  put(entry: CacheEntry): Promise<void> {
    // Also when another call has failed meanwhile: the first cache will not be asked again.
    return this.run(
      (c) => c.put(entry),
      () => this.fallback.put(entry),
    );
  }
  delete(id: string): Promise<void> {
    return this.run(
      (c) => c.delete(id),
      () => this.fallback.delete(id),
    );
  }
  all(): Promise<CacheEntry[]> {
    return this.run(
      (c) => c.all(),
      (entries) => this.read(() => Promise.all(entries.map((e) => this.fallback.put(e)))),
    );
  }
}

/** The database of the time before accounts: all of it was the author's. */
export const LEGACY_DB_NAME = 'ecde';
/** One database per user: users of one computer never see each other's cache. */
export const userDbName = (userId: string): string => `ecde-${userId}`;
const DOCS = 'docs';
/** The single working draft of stages 1–2; kept so that it can be adopted as a document. */
const DRAFTS = 'drafts';
const DRAFT_KEY = 'current';

/** Stored JSON → entry; null when it is not one (a broken record must not break the app). */
export function entryFrom(raw: unknown): CacheEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  try {
    if (typeof r.id !== 'string') throw new Error('no id');
    const meta = r.meta == null ? null : docMetaSchema.parse(r.meta);
    return {
      id: r.id,
      doc: validDocument(r.doc),
      meta,
      base: typeof r.base === 'number' ? r.base : null,
      ...(Array.isArray(r.sent) ? { sent: r.sent.map((d) => validDocument(d)) } : {}),
      themeId: typeof r.themeId === 'string' ? r.themeId : null,
      dirty: r.dirty === true,
      ...(typeof r.version === 'string' ? { version: r.version } : {}),
      ...(typeof r.chain === 'string' ? { chain: r.chain } : {}),
    };
  } catch (e) {
    console.warn('Cached document is not valid, ignored', e);
    return null;
  }
}

/**
 * Deletes a database. Another tab that keeps it open blocks the deletion until it closes;
 * the caller does not wait for that longer than a moment (the browser finishes it later).
 */
async function deleteSoon(name: string): Promise<void> {
  await Promise.race([deleteDB(name), new Promise((r) => setTimeout(r, 2000))]);
}

export class IdbCache implements DocCache {
  private db: Promise<IDBPDatabase> | undefined;

  constructor(readonly name: string = LEGACY_DB_NAME) {}

  private open(): Promise<IDBPDatabase> {
    this.db ??= openDB(this.name, 2, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(DRAFTS)) db.createObjectStore(DRAFTS);
        if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS, { keyPath: 'id' });
      },
    });
    return this.db;
  }

  async get(id: string): Promise<CacheEntry | null> {
    return entryFrom(await (await this.open()).get(DOCS, id));
  }

  async put(entry: CacheEntry): Promise<void> {
    await (await this.open()).put(DOCS, entry);
  }

  async delete(id: string): Promise<void> {
    await (await this.open()).delete(DOCS, id);
  }

  async all(): Promise<CacheEntry[]> {
    const raw: unknown[] = await (await this.open()).getAll(DOCS);
    return raw.map(entryFrom).filter((e) => e !== null);
  }

  /** The draft of stages 1–2, as stored. */
  async legacyDraft(): Promise<unknown> {
    return (await this.open()).get(DRAFTS, DRAFT_KEY);
  }

  async deleteLegacyDraft(): Promise<void> {
    await (await this.open()).delete(DRAFTS, DRAFT_KEY);
  }

  /** Closes the connection, so that the database can be deleted. */
  async close(): Promise<void> {
    if (this.db) (await this.db).close();
    this.db = undefined;
  }

  /**
   * Moves everything from the database of the time before accounts into this one, then deletes
   * it: unsent changes of the author must not be lost. Entries already here win. Does nothing
   * when there is no such database.
   */
  async adoptLegacy(): Promise<void> {
    const names = (await indexedDB.databases?.())?.map((d) => d.name);
    if (names && !names.includes(LEGACY_DB_NAME)) return;
    const legacy = new IdbCache(LEGACY_DB_NAME);
    const entries: unknown[] = await (await legacy.open()).getAll(DOCS);
    const draft = await legacy.legacyDraft();
    const db = await this.open();
    for (const raw of entries) {
      const id = (raw as { id?: unknown }).id;
      if (typeof id === 'string' && (await db.get(DOCS, id)) === undefined) {
        await db.put(DOCS, raw);
      }
    }
    if (draft !== undefined && (await db.get(DRAFTS, DRAFT_KEY)) === undefined) {
      await db.put(DRAFTS, draft, DRAFT_KEY);
    }
    await legacy.close();
    await deleteSoon(LEGACY_DB_NAME);
  }

  /** Deletes this database (signing out on a shared computer). */
  async destroy(): Promise<void> {
    await this.close();
    await deleteSoon(this.name);
  }
}

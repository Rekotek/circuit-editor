import { nanoid } from 'nanoid';
import { HttpApi } from '../storage/api.ts';
import { FallbackCache, IdbCache, MemoryCache, userDbName } from '../storage/cache.ts';
import { userSchema, type User } from '../storage/contract.ts';
import { tabsLock } from '../storage/locks.ts';
import { SyncEngine } from '../storage/sync.ts';
import { ui } from './strings.ts';

/** One server client for the whole application (the session cookie says who uses it). */
export const api = new HttpApi();
export const newId = (): string => nanoid(12);

/*
 * The cache and the sync engine belong to the signed-in user: each user has an IndexedDB
 * database of their own (ADR-042, docs/DECISIONS.md). They are made by `startSession`, before any
 * page that uses them is shown; modules read them through these live bindings.
 */
/** IndexedDB itself: also holds the draft of the earlier editor. */
export let idb = new IdbCache(userDbName('-'));
/** IndexedDB while it works, memory when the browser refuses it (some private windows). */
export let cache = new FallbackCache(idb, new MemoryCache());
export let engine = makeEngine();
export let user: User | null = null;

function makeEngine(): SyncEngine {
  return new SyncEngine(api, cache, {
    newId,
    copyTitle: (title, at) => ui.library.conflictCopy(title, formatDate(at)),
    // The tabs of one user share the database, and so the lock.
    lock: tabsLock(idb.name),
  });
}

/** The user who signed in last on this computer: the application opens their cache offline. */
export const LAST_USER = 'ecde:user';

export function rememberedUser(): User | null {
  try {
    const raw = localStorage.getItem(LAST_USER);
    return raw === null ? null : userSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Switch the cache and the sync engine to this user. `shortSession` (ADR-047): the login was on
 * somebody else's computer. The user is then not kept for work without a connection, and one
 * kept before is forgotten: after the browser is closed nobody opens this cache without a login.
 */
export async function startSession(next: User, shortSession = false): Promise<void> {
  if (user?.id !== next.id) {
    idb = new IdbCache(userDbName(next.id));
    cache = new FallbackCache(idb, new MemoryCache());
    engine = makeEngine();
    // Before accounts every cached schematic was the author's.
    if (next.id === 'author') await idb.adoptLegacy().catch(() => undefined);
  }
  user = next;
  api.userId = next.id;
  try {
    if (shortSession) localStorage.removeItem(LAST_USER);
    else localStorage.setItem(LAST_USER, JSON.stringify(next));
  } catch {
    // Private windows may refuse: the user then signs in again when offline.
  }
}

/** Unsent changes of the signed-in user: a sign-out would lose them. */
export async function unsentCount(): Promise<number> {
  return (await cache.all()).filter((e) => e.dirty).length;
}

/**
 * Sign out: the server session ends, this user's cache is deleted, the page starts afresh.
 * Without a connection the session cookie (HttpOnly) would stay and let the next person in as
 * this user: then nothing is deleted and the error goes to the caller.
 */
export async function signOut(): Promise<void> {
  await api.logout();
  await idb.destroy().catch(() => undefined);
  try {
    localStorage.removeItem(LAST_USER);
  } catch {
    // Nothing to forget.
  }
  user = null;
  window.location.assign('/');
}

export function formatDate(at: Date): string {
  return at.toLocaleDateString('ru-RU');
}

export function formatDateTime(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
}

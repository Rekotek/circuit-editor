import { z } from 'zod';
import type { Doc } from '../model/document.ts';
import {
  accountSchema,
  backupSchema,
  docMetaSchema,
  sharedDocSchema,
  signedInSchema,
  themeSchema,
  validDocument,
  type Account,
  type Backup,
  type DocMeta,
  type RestoreResult,
  type SharedDoc,
  type SignedIn,
  type Theme,
  type Visibility,
} from './contract.ts';

/** The server could not be reached or did not answer as the API (network down, 5xx, a login page). */
export class OfflineError extends Error {
  constructor(cause?: unknown) {
    super('Server is not reachable', { cause });
    this.name = 'OfflineError';
  }
}

/** The server answered with an error: `code` is its `error` field, `payload` the whole body. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly payload: Record<string, unknown> = {},
  ) {
    super(`API ${status} ${code}`);
    this.name = 'ApiError';
  }
}

/**
 * No usable answer for now: no connection, or the sign-in ran out (401; the application then
 * asks to sign in again). Local changes are kept and sent later; cached documents stay available.
 */
export const isUnreachable = (e: unknown): boolean =>
  e instanceof OfflineError || (e instanceof ApiError && e.status === 401);

export interface StoredDoc {
  readonly meta: DocMeta;
  readonly doc: Doc;
}

/** A document as `GET` gives it to any reader: `owner` is set when it is another user's. */
export interface ReadableDoc extends StoredDoc {
  readonly owner: { readonly id: string; readonly displayName: string } | null;
}

/** The server as the client sees it (docs/plans/stage-3.md, «Контракт API»). */
export interface Api {
  listDocuments(): Promise<DocMeta[]>;
  getDocument(id: string): Promise<StoredDoc>;
  createDocument(id: string, doc: Doc, themeId: string | null): Promise<DocMeta>;
  /** Save over `revision`; a stale one rejects with ApiError 409 `conflict` (payload: meta, body). */
  saveDocument(id: string, revision: number, doc: Doc): Promise<DocMeta>;
  moveDocument(id: string, themeId: string | null): Promise<DocMeta>;
  deleteDocument(id: string): Promise<void>;
  duplicateDocument(id: string, newId: string, title: string): Promise<DocMeta>;
  listThemes(): Promise<Theme[]>;
  createTheme(id: string, name: string): Promise<Theme>;
  renameTheme(id: string, name: string): Promise<Theme>;
  /** Put the themes into this order; returns the new list. */
  orderThemes(order: readonly string[]): Promise<Theme[]>;
  deleteTheme(id: string): Promise<void>;
  backup(): Promise<Backup>;
  restore(backup: Backup): Promise<RestoreResult>;
}

const metaRes = z.object({ meta: docMetaSchema });
const accountRes = z.object({ user: accountSchema });
const themeRes = z.object({ theme: themeSchema });
const restoreRes = z.object({ documents: z.int(), themes: z.int(), newIds: z.int() });

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const KEEPALIVE_LIMIT = 60_000;

export class HttpApi implements Api {
  /** Called when the server says nobody is signed in (the session ran out or was ended). */
  onUnauthorized: (() => void) | undefined;
  /**
   * The user this page works for, sent with every request: the server refuses (401
   * `user-changed`) when the session cookie belongs to someone else (another tab signed in).
   */
  userId: string | undefined;

  constructor(
    private readonly fetchFn: Fetch = (input, init) => fetch(input, init),
    private readonly base = '',
  ) {}

  private async call(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<unknown> {
    const text = body === undefined ? undefined : JSON.stringify(body);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}${path}`, {
        method,
        headers: {
          ...(text === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(this.userId === undefined ? {} : { 'X-ECDE-User': this.userId }),
          ...headers,
        },
        body: text,
        // A save started while the page is being closed should still reach the server.
        // Browsers refuse keepalive bodies over 64 KiB, so larger ones go without it.
        keepalive: text !== undefined && new TextEncoder().encode(text).length < KEEPALIVE_LIMIT,
      });
    } catch (e) {
      throw new OfflineError(e);
    }
    if (res.status === 204) return null;
    let data: unknown;
    try {
      data = await res.json();
    } catch (e) {
      // Not our API: a proxy error page or the Access login page.
      throw new OfflineError(e);
    }
    if (res.ok) return data;
    if (res.status >= 500) throw new OfflineError(data);
    if (res.status === 401 && path !== '/api/login') this.onUnauthorized?.();
    const payload =
      typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
    throw new ApiError(
      res.status,
      typeof payload.error === 'string' ? payload.error : 'error',
      payload,
    );
  }

  private doc = (id: string) => `/api/documents/${encodeURIComponent(id)}`;
  private theme = (id: string) => `/api/themes/${encodeURIComponent(id)}`;

  async listDocuments(): Promise<DocMeta[]> {
    return z
      .object({ documents: z.array(docMetaSchema) })
      .parse(await this.call('GET', '/api/documents')).documents;
  }

  /**
   * An own document, to edit. Another user's document that this user may only read rejects
   * with ApiError 403 `read-only`: it must never get into the cache and the queue of changes.
   */
  async getDocument(id: string): Promise<StoredDoc> {
    const { meta, doc, owner } = await this.readDocument(id);
    if (owner !== null) throw new ApiError(403, 'read-only');
    return { meta, doc };
  }

  async createDocument(id: string, doc: Doc, themeId: string | null): Promise<DocMeta> {
    const data = await this.call(
      'PUT',
      this.doc(id),
      { body: doc, themeId },
      { 'If-None-Match': '*' },
    );
    return metaRes.parse(data).meta;
  }

  async saveDocument(id: string, revision: number, doc: Doc): Promise<DocMeta> {
    const data = await this.call(
      'PUT',
      this.doc(id),
      { body: doc },
      { 'If-Match': String(revision) },
    );
    return metaRes.parse(data).meta;
  }

  async moveDocument(id: string, themeId: string | null): Promise<DocMeta> {
    return metaRes.parse(await this.call('PATCH', this.doc(id), { themeId })).meta;
  }

  async deleteDocument(id: string): Promise<void> {
    await this.call('DELETE', this.doc(id));
  }

  async duplicateDocument(id: string, newId: string, title: string): Promise<DocMeta> {
    const data = await this.call('POST', `${this.doc(id)}/duplicate`, { id: newId, title });
    return metaRes.parse(data).meta;
  }

  /** Any document this user may read, with its owner when it is not this user's. */
  async readDocument(id: string): Promise<ReadableDoc> {
    const data = z
      .object({
        meta: docMetaSchema,
        body: z.unknown(),
        owner: z.object({ id: z.string(), displayName: z.string() }).optional(),
      })
      .parse(await this.call('GET', this.doc(id)));
    return { meta: data.meta, doc: validDocument(data.body), owner: data.owner ?? null };
  }

  async setVisibility(id: string, visibility: Visibility): Promise<DocMeta> {
    return metaRes.parse(await this.call('PATCH', this.doc(id), { visibility })).meta;
  }

  /** Documents of other users this user may read. */
  async listShared(): Promise<SharedDoc[]> {
    return z
      .object({ documents: z.array(sharedDocSchema) })
      .parse(await this.call('GET', '/api/shared')).documents;
  }

  async me(): Promise<SignedIn> {
    return signedInSchema.parse(await this.call('GET', '/api/me'));
  }

  /**
   * ApiError 401 `bad-login` for a wrong login or password, 429 `too-many-attempts`.
   * `shortSession`: somebody else's computer (ADR-047).
   */
  async login(login: string, password: string, shortSession = false): Promise<SignedIn> {
    const body = { login, password, shortSession };
    return signedInSchema.parse(await this.call('POST', '/api/login', body));
  }

  async logout(): Promise<void> {
    await this.call('POST', '/api/logout');
  }

  /** ApiError 403 `bad-password` when the current password is wrong. */
  async changePassword(current: string, next: string): Promise<void> {
    await this.call('POST', '/api/password', { current, next });
  }

  async listAccounts(): Promise<Account[]> {
    return z.object({ users: z.array(accountSchema) }).parse(await this.call('GET', '/api/users'))
      .users;
  }

  async createAccount(login: string, displayName: string, password: string): Promise<Account> {
    return accountRes.parse(await this.call('POST', '/api/users', { login, displayName, password }))
      .user;
  }

  async updateAccount(
    id: string,
    change: { displayName?: string; password?: string; disabled?: boolean },
  ): Promise<Account> {
    return accountRes.parse(
      await this.call('PATCH', `/api/users/${encodeURIComponent(id)}`, change),
    ).user;
  }

  async listThemes(): Promise<Theme[]> {
    return z.object({ themes: z.array(themeSchema) }).parse(await this.call('GET', '/api/themes'))
      .themes;
  }

  async createTheme(id: string, name: string): Promise<Theme> {
    return themeRes.parse(await this.call('POST', '/api/themes', { id, name })).theme;
  }

  async renameTheme(id: string, name: string): Promise<Theme> {
    return themeRes.parse(await this.call('PATCH', this.theme(id), { name })).theme;
  }

  async orderThemes(order: readonly string[]): Promise<Theme[]> {
    return z
      .object({ themes: z.array(themeSchema) })
      .parse(await this.call('PUT', '/api/themes', { order })).themes;
  }

  async deleteTheme(id: string): Promise<void> {
    await this.call('DELETE', this.theme(id));
  }

  async backup(): Promise<Backup> {
    return backupSchema.parse(await this.call('GET', '/api/backup'));
  }

  async restore(backup: Backup): Promise<RestoreResult> {
    return restoreRes.parse(await this.call('POST', '/api/restore', backup));
  }
}

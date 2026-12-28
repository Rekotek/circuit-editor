import type { D1Database } from '@cloudflare/workers-types';
import type { Doc } from '../src/model/document.ts';
import {
  MAX_BODY_BYTES,
  MAX_STUDENT_DOCUMENTS,
  MAX_TITLE_LENGTH,
  validDocument,
  type DocMeta,
  type SharedDoc,
  type User,
  type Visibility,
} from '../src/storage/contract.ts';
import { HttpError } from './http.ts';

interface Row {
  id: string;
  title: string;
  subtitle: string;
  theme_id: string | null;
  sheet_format: DocMeta['sheetFormat'];
  orientation: DocMeta['orientation'];
  lang: DocMeta['lang'];
  created_at: string;
  updated_at: string;
  revision: number;
  body: string;
  deleted_at: string | null;
  owner_id: string;
  visibility: Visibility;
  /** 1 when the owner's account is blocked (joined from `users`). */
  owner_disabled: number;
}

const META_COLUMNS =
  'id, title, subtitle, theme_id, sheet_format, orientation, lang, created_at, updated_at, revision, visibility';

const toMeta = (r: Omit<Row, 'body' | 'deleted_at' | 'owner_id' | 'owner_disabled'>): DocMeta => ({
  id: r.id,
  title: r.title,
  subtitle: r.subtitle,
  themeId: r.theme_id,
  sheetFormat: r.sheet_format,
  orientation: r.orientation,
  lang: r.lang,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  revision: r.revision,
  visibility: r.visibility,
});

/**
 * Who may do what (ADR-042, docs/DECISIONS.md): the owner reads and writes; others read a shared
 * document; the admin reads every document. Nobody writes into another user's document; the
 * admin may only close one (ADR-047). A shared document of a blocked owner is read by the
 * admin alone (ADR-047).
 */
const canRead = (r: Pick<Row, 'owner_id' | 'visibility' | 'owner_disabled'>, user: User): boolean =>
  r.owner_id === user.id ||
  user.role === 'admin' ||
  (r.visibility === 'shared' && r.owner_disabled === 0);

/**
 * Untrusted body → validated document and its stored text. 400 when invalid or when the title
 * or the subtitle is too long (ADR-047), 413 when too big.
 */
export function checkedBody(json: unknown): { doc: Doc; text: string } {
  let doc: Doc;
  try {
    doc = validDocument(json);
  } catch (e) {
    throw new HttpError(400, 'bad-document', {
      message: e instanceof Error ? e.message : String(e),
    });
  }
  // Not in the document schema: documents cached before the limit must still be read.
  if (doc.title.length > MAX_TITLE_LENGTH || doc.subtitle.length > MAX_TITLE_LENGTH) {
    throw new HttpError(400, 'title-too-long', { max: MAX_TITLE_LENGTH });
  }
  const text = JSON.stringify(doc);
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) throw new HttpError(413, 'too-large');
  return { doc, text };
}

/** The list columns are always derived from the body, never sent separately. */
const derived = (doc: Doc) =>
  [doc.title, doc.subtitle, doc.page.format, doc.page.orientation, doc.lang] as const;

/**
 * How many live documents the user may have (ADR-047): a student has a limit, the admin none.
 */
export const documentLimit = (user: User): number | null =>
  user.role === 'student' ? MAX_STUDENT_DOCUMENTS : null;

/** A theme of this owner, or none. */
export async function requireTheme(
  db: D1Database,
  themeId: string | null,
  ownerId: string,
): Promise<void> {
  if (themeId === null) return;
  const row = await db
    .prepare('SELECT id FROM themes WHERE id = ? AND owner_id = ? AND deleted_at IS NULL')
    .bind(themeId, ownerId)
    .first();
  if (!row) throw new HttpError(400, 'unknown-theme');
}

/** The user's own documents. */
export async function listDocuments(db: D1Database, ownerId: string): Promise<DocMeta[]> {
  const rows = await db
    .prepare(
      `SELECT ${META_COLUMNS} FROM documents WHERE owner_id = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC`,
    )
    .bind(ownerId)
    .all<Row>();
  return rows.results.map(toMeta);
}

/**
 * Documents of other users that this user may read: shared ones of owners who are not
 * blocked; for the admin, all.
 */
export async function listShared(db: D1Database, user: User): Promise<SharedDoc[]> {
  const rows = await db
    .prepare(
      `SELECT d.${META_COLUMNS.split(', ').join(', d.')}, d.owner_id, u.display_name
       FROM documents d JOIN users u ON u.id = d.owner_id
       WHERE d.owner_id != ? AND d.deleted_at IS NULL
         AND (? OR (d.visibility = 'shared' AND u.disabled_at IS NULL))
       ORDER BY u.display_name, d.updated_at DESC`,
    )
    .bind(user.id, user.role === 'admin' ? 1 : 0)
    .all<Row & { display_name: string }>();
  return rows.results.map((r) => ({
    ...toMeta(r),
    ownerId: r.owner_id,
    ownerName: r.display_name,
  }));
}

async function row(db: D1Database, id: string): Promise<Row | null> {
  return db
    .prepare(
      `SELECT d.*, (u.disabled_at IS NOT NULL) AS owner_disabled
       FROM documents d LEFT JOIN users u ON u.id = d.owner_id WHERE d.id = ?`,
    )
    .bind(id)
    .first<Row>();
}

/** A live document the user may read; otherwise 404 with nothing about it. */
async function readable(db: D1Database, id: string, user: User): Promise<Row> {
  const r = await row(db, id);
  if (!r || r.deleted_at !== null || !canRead(r, user)) throw new HttpError(404, 'not-found');
  return r;
}

/** A live document of the user: 404 when it cannot be read, 403 when it can only be read. */
async function writable(db: D1Database, id: string, user: User): Promise<Row> {
  const r = await readable(db, id, user);
  if (r.owner_id !== user.id) throw new HttpError(403, 'read-only');
  return r;
}

export interface StoredDocument {
  meta: DocMeta;
  body: unknown;
  /** Another user's document, open to this one for reading only; absent for an own document. */
  owner?: { id: string; displayName: string };
}

export async function getDocument(db: D1Database, id: string, user: User): Promise<StoredDocument> {
  const r = await readable(db, id, user);
  const res: StoredDocument = { meta: toMeta(r), body: JSON.parse(r.body) as unknown };
  if (r.owner_id === user.id) return res;
  const owner = await db
    .prepare('SELECT display_name FROM users WHERE id = ?')
    .bind(r.owner_id)
    .first<{ display_name: string }>();
  return { ...res, owner: { id: r.owner_id, displayName: owner?.display_name ?? '' } };
}

/**
 * Create with a client-made id. Repeating the same create is not an error (a lost response).
 * Ids are shared by all users: an id another user holds is `id-taken`, with nothing about it.
 * A student at the limit of documents gets `too-many-documents`; the limit is checked by the
 * statement that writes, and only for an id that is free, so a repeated create still answers.
 */
export async function createDocument(
  db: D1Database,
  id: string,
  json: unknown,
  themeId: string | null,
  now: string,
  user: User,
): Promise<{ meta: DocMeta; created: boolean }> {
  const { doc, text } = checkedBody(json);
  await requireTheme(db, themeId, user.id);
  const limit = documentLimit(user);
  const res = await db
    .prepare(
      `INSERT INTO documents (id, title, subtitle, sheet_format, orientation, lang, theme_id,
         created_at, updated_at, revision, body, owner_id)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?
       WHERE ? IS NULL OR ? >
         (SELECT COUNT(*) FROM documents WHERE owner_id = ? AND deleted_at IS NULL)
       ON CONFLICT (id) DO NOTHING`,
    )
    .bind(id, ...derived(doc), themeId, now, now, text, user.id, limit, limit, user.id)
    .run();
  const r = await row(db, id);
  if (!r) {
    if (limit !== null) throw new HttpError(409, 'too-many-documents', { max: limit });
    throw new HttpError(500, 'not-stored');
  }
  if (res.meta.changes === 1) return { meta: toMeta(r), created: true };
  if (r.deleted_at !== null || r.owner_id !== user.id) throw new HttpError(409, 'id-taken');
  if (r.body === text) return { meta: toMeta(r), created: false };
  throw new HttpError(409, 'conflict', { meta: toMeta(r), body: JSON.parse(r.body) as unknown });
}

/** Save over the given revision. The check and the write are one statement (ADR-008). */
export async function saveDocument(
  db: D1Database,
  id: string,
  revision: number,
  json: unknown,
  now: string,
  user: User,
): Promise<DocMeta> {
  const { doc, text } = checkedBody(json);
  const res = await db
    .prepare(
      `UPDATE documents SET title = ?, subtitle = ?, sheet_format = ?, orientation = ?, lang = ?,
         body = ?, updated_at = ?, revision = revision + 1
       WHERE id = ? AND revision = ? AND owner_id = ? AND deleted_at IS NULL`,
    )
    .bind(...derived(doc), text, now, id, revision, user.id)
    .run();
  const r = await writable(db, id, user);
  if (res.meta.changes !== 1) {
    throw new HttpError(409, 'conflict', { meta: toMeta(r), body: JSON.parse(r.body) as unknown });
  }
  return toMeta(r);
}

/** Theme is list metadata: moving a document is not an edit (no new revision, same date). */
export async function moveDocument(
  db: D1Database,
  id: string,
  themeId: string | null,
  user: User,
): Promise<DocMeta> {
  await writable(db, id, user);
  await requireTheme(db, themeId, user.id);
  await db.prepare('UPDATE documents SET theme_id = ? WHERE id = ?').bind(themeId, id).run();
  return toMeta(await writable(db, id, user));
}

/**
 * Open the document to everybody for reading, or close it. Not an edit, like a move.
 * The admin may close another user's document (ADR-047); only the owner opens one.
 */
export async function setVisibility(
  db: D1Database,
  id: string,
  visibility: Visibility,
  user: User,
): Promise<DocMeta> {
  const r = await readable(db, id, user);
  const closing = user.role === 'admin' && visibility === 'private';
  if (r.owner_id !== user.id && !closing) throw new HttpError(403, 'read-only');
  await db.prepare('UPDATE documents SET visibility = ? WHERE id = ?').bind(visibility, id).run();
  return toMeta(await readable(db, id, user));
}

/** Deleting what is already gone is not an error; another user's document is. */
export async function deleteDocument(
  db: D1Database,
  id: string,
  now: string,
  user: User,
): Promise<void> {
  const r = await row(db, id);
  if (!r || r.deleted_at !== null) return;
  await writable(db, id, user);
  await db.prepare('UPDATE documents SET deleted_at = ? WHERE id = ?').bind(now, id).run();
}

/**
 * A copy into the user's own documents: of an own document, or of one the user may read.
 * The copy is private; it keeps the theme only when the source is the user's own.
 */
export async function duplicateDocument(
  db: D1Database,
  sourceId: string,
  id: string,
  title: string,
  now: string,
  user: User,
): Promise<DocMeta> {
  const source = await readable(db, sourceId, user);
  const body = { ...(JSON.parse(source.body) as Record<string, unknown>), title };
  const themeId = source.owner_id === user.id ? source.theme_id : null;
  const { meta, created } = await createDocument(db, id, body, themeId, now, user);
  if (!created) throw new HttpError(409, 'id-taken');
  return meta;
}

import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import {
  BACKUP_FORMAT,
  themeKey,
  type Backup,
  type RestoreResult,
  type User,
} from '../src/storage/contract.ts';
import { checkedBody, documentLimit } from './documents.ts';
import { HttpError } from './http.ts';
import { listThemes, nextSort, themeLimit } from './themes.ts';

/** Everything that is not deleted, as one JSON (SPEC §6, «Обмен»). */
/** The user's own documents and themes. */
export async function backup(db: D1Database, now: string, ownerId: string): Promise<Backup> {
  const docs = await db
    .prepare(
      `SELECT id, theme_id, created_at, updated_at, body FROM documents
       WHERE owner_id = ? AND deleted_at IS NULL ORDER BY created_at, id`,
    )
    .bind(ownerId)
    .all<{
      id: string;
      theme_id: string | null;
      created_at: string;
      updated_at: string;
      body: string;
    }>();
  return {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: now,
    themes: await listThemes(db, ownerId),
    documents: docs.results.map((d) => ({
      id: d.id,
      themeId: d.theme_id,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
      body: JSON.parse(d.body) as unknown,
    })),
  };
}

async function takenIds(db: D1Database, table: 'documents' | 'themes'): Promise<Set<string>> {
  const rows = await db.prepare(`SELECT id FROM ${table}`).all<{ id: string }>();
  return new Set(rows.results.map((r) => r.id));
}

/**
 * Restore never overwrites: a document whose id is taken (also by a deleted one) gets a new id;
 * a theme is found by id, then by name, otherwise created. Everything is validated first and
 * written in one batch, so a bad backup changes nothing. Neither does one that would take a
 * student over the limit of documents or themes (ADR-047).
 */
export async function restore(
  db: D1Database,
  data: Backup,
  now: string,
  user: User,
): Promise<RestoreResult> {
  const ownerId = user.id;
  const bodies = data.documents.map((d) => checkedBody(d.body));
  const maxDocs = documentLimit(user);
  if (maxDocs !== null && data.documents.length > 0) {
    const have = await db
      .prepare('SELECT COUNT(*) AS n FROM documents WHERE owner_id = ? AND deleted_at IS NULL')
      .bind(ownerId)
      .first<{ n: number }>();
    if ((have?.n ?? 0) + data.documents.length > maxDocs) {
      throw new HttpError(409, 'too-many-documents', { max: maxDocs });
    }
  }

  const live = await listThemes(db, ownerId);
  const liveBefore = live.length;
  const themeIds = await takenIds(db, 'themes');
  const writes: D1PreparedStatement[] = [];
  const themeMap = new Map<string, string>();
  let sort = await nextSort(db, ownerId);
  let themes = 0;
  for (const t of data.themes) {
    const found =
      live.find((x) => x.id === t.id) ?? live.find((x) => themeKey(x.name) === themeKey(t.name));
    if (found) {
      themeMap.set(t.id, found.id);
      continue;
    }
    const id = themeIds.has(t.id) ? crypto.randomUUID() : t.id;
    themeIds.add(id);
    const name = t.name.normalize('NFC').trim() || '—';
    live.push({ id, name, sort });
    themeMap.set(t.id, id);
    writes.push(
      db
        .prepare('INSERT INTO themes (id, name, sort, updated_at, owner_id) VALUES (?, ?, ?, ?, ?)')
        .bind(id, name, sort++, now, ownerId),
    );
    themes++;
  }
  // Themes found by id or by name are reused and need no room.
  const maxThemes = themeLimit(user);
  if (maxThemes !== null && themes > 0 && liveBefore + themes > maxThemes) {
    throw new HttpError(409, 'too-many-themes', { max: maxThemes });
  }

  const docIds = await takenIds(db, 'documents');
  let newIds = 0;
  data.documents.forEach((d, i) => {
    const checked = bodies[i];
    if (!checked) return;
    const { doc, text } = checked;
    let id = d.id;
    if (docIds.has(id)) {
      id = crypto.randomUUID();
      newIds++;
    }
    docIds.add(id);
    const themeId = d.themeId === null ? null : (themeMap.get(d.themeId) ?? null);
    writes.push(
      db
        .prepare(
          `INSERT INTO documents (id, title, subtitle, sheet_format, orientation, lang, theme_id,
             created_at, updated_at, revision, body, owner_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(
          id,
          doc.title,
          doc.subtitle,
          doc.page.format,
          doc.page.orientation,
          doc.lang,
          themeId,
          d.createdAt,
          d.updatedAt,
          text,
          ownerId,
        ),
    );
  });
  if (writes.length > 0) await db.batch(writes);
  return { documents: data.documents.length, themes, newIds };
}

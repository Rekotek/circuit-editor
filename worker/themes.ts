import type { D1Database } from '@cloudflare/workers-types';
import { MAX_STUDENT_THEMES, themeKey, type Theme, type User } from '../src/storage/contract.ts';
import { HttpError } from './http.ts';

/** Themes belong to one user each (ADR-042, docs/DECISIONS.md); every function takes the owner. */
export async function listThemes(db: D1Database, ownerId: string): Promise<Theme[]> {
  const rows = await db
    .prepare(
      'SELECT id, name, sort FROM themes WHERE owner_id = ? AND deleted_at IS NULL ORDER BY sort, id',
    )
    .bind(ownerId)
    .all<Theme>();
  return rows.results;
}

/** Trimmed, NFC, not empty, not used by another live theme (case-insensitive). */
async function checkedName(
  db: D1Database,
  ownerId: string,
  raw: string,
  selfId?: string,
): Promise<string> {
  const name = raw.normalize('NFC').trim();
  if (name === '') throw new HttpError(400, 'name-empty');
  const taken = (await listThemes(db, ownerId)).some(
    (t) => t.id !== selfId && themeKey(t.name) === themeKey(name),
  );
  if (taken) throw new HttpError(409, 'name-taken');
  return name;
}

export async function nextSort(db: D1Database, ownerId: string): Promise<number> {
  const row = await db
    .prepare('SELECT MAX(sort) AS m FROM themes WHERE owner_id = ? AND deleted_at IS NULL')
    .bind(ownerId)
    .first<{ m: number | null }>();
  return (row?.m ?? 0) + 1;
}

/** How many live themes the user may have (ADR-047): a student has a limit, the admin none. */
export const themeLimit = (user: User): number | null =>
  user.role === 'student' ? MAX_STUDENT_THEMES : null;

/** A student at the limit of themes gets `too-many-themes`; the writing statement checks it. */
export async function createTheme(
  db: D1Database,
  id: string,
  rawName: string,
  now: string,
  user: User,
): Promise<Theme> {
  const ownerId = user.id;
  const name = await checkedName(db, ownerId, rawName);
  const sort = await nextSort(db, ownerId);
  const limit = themeLimit(user);
  const res = await db
    .prepare(
      `INSERT INTO themes (id, name, sort, updated_at, owner_id)
       SELECT ?, ?, ?, ?, ?
       WHERE ? IS NULL OR ? >
         (SELECT COUNT(*) FROM themes WHERE owner_id = ? AND deleted_at IS NULL)
       ON CONFLICT (id) DO NOTHING`,
    )
    .bind(id, name, sort, now, ownerId, limit, limit, ownerId)
    .run();
  if (res.meta.changes !== 1) {
    const taken = await db.prepare('SELECT id FROM themes WHERE id = ?').bind(id).first();
    if (!taken && limit !== null) throw new HttpError(409, 'too-many-themes', { max: limit });
    throw new HttpError(409, 'id-taken');
  }
  return { id, name, sort };
}

export async function renameTheme(
  db: D1Database,
  id: string,
  rawName: string,
  now: string,
  ownerId: string,
): Promise<Theme> {
  const name = await checkedName(db, ownerId, rawName, id);
  await db
    .prepare(
      'UPDATE themes SET name = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND deleted_at IS NULL',
    )
    .bind(name, now, id, ownerId)
    .run();
  const theme = (await listThemes(db, ownerId)).find((t) => t.id === id);
  if (!theme) throw new HttpError(404, 'not-found');
  return theme;
}

/**
 * Put the themes into the given order. Themes that are not named keep their relative order
 * after the named ones (another computer may have added one meanwhile).
 */
export async function orderThemes(
  db: D1Database,
  order: readonly string[],
  now: string,
  ownerId: string,
): Promise<Theme[]> {
  const live = await listThemes(db, ownerId);
  const wanted = [...new Set(order)].filter((id) => live.some((t) => t.id === id));
  const ids = [...wanted, ...live.map((t) => t.id).filter((id) => !wanted.includes(id))];
  if (ids.length > 0) {
    await db.batch(
      ids.map((id, i) =>
        db.prepare('UPDATE themes SET sort = ?, updated_at = ? WHERE id = ?').bind(i + 1, now, id),
      ),
    );
  }
  return listThemes(db, ownerId);
}

/** The theme goes away; its documents move to "no theme" in the same transaction. */
export async function deleteTheme(
  db: D1Database,
  id: string,
  now: string,
  ownerId: string,
): Promise<void> {
  await db.batch([
    db
      .prepare('UPDATE documents SET theme_id = NULL WHERE theme_id = ? AND owner_id = ?')
      .bind(id, ownerId),
    db
      .prepare(
        `UPDATE themes SET deleted_at = ?, updated_at = ?
         WHERE id = ? AND owner_id = ? AND deleted_at IS NULL`,
      )
      .bind(now, now, id, ownerId),
  ]);
}

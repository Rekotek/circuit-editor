import type { Doc } from '../model/document.ts';
import { ApiError, OfflineError, type Api, type StoredDoc } from '../storage/api.ts';
import type { Backup, DocMeta, RestoreResult, Theme } from '../storage/contract.ts';

/**
 * The server in memory, with the same revision rules as the Worker (worker/documents.ts).
 * `offline` makes every call fail; `loseNextAnswer` applies the next write and drops its answer.
 */
export class FakeApi implements Api {
  readonly docs = new Map<string, StoredDoc>();
  readonly deleted = new Set<string>();
  readonly calls: string[] = [];
  offline = false;
  loseNextAnswer = false;
  /** Next write is refused with this error instead of being applied. */
  refuseWith: ApiError | undefined;
  clock = new Date('2026-11-22T10:00:00.000Z');

  private enter(call: string): void {
    this.calls.push(call);
    if (this.offline) throw new OfflineError();
  }

  private leave(): void {
    if (this.loseNextAnswer) {
      this.loseNextAnswer = false;
      throw new OfflineError();
    }
  }

  private meta(
    id: string,
    doc: Doc,
    themeId: string | null,
    revision: number,
    createdAt: string,
  ): DocMeta {
    return {
      id,
      title: doc.title,
      subtitle: doc.subtitle,
      themeId,
      sheetFormat: doc.page.format,
      orientation: doc.page.orientation,
      lang: doc.lang,
      createdAt,
      updatedAt: this.clock.toISOString(),
      revision,
      visibility: 'private',
    };
  }

  /** A change made "on the other computer". */
  serverEdit(id: string, doc: Doc): void {
    const cur = this.docs.get(id);
    if (!cur) throw new Error(`no document ${id}`);
    this.docs.set(id, {
      doc,
      meta: this.meta(id, doc, cur.meta.themeId, cur.meta.revision + 1, cur.meta.createdAt),
    });
  }

  listDocuments(): Promise<DocMeta[]> {
    this.enter('list');
    return Promise.resolve([...this.docs.values()].map((d) => d.meta));
  }

  async getDocument(id: string): Promise<StoredDoc> {
    this.enter(`get ${id}`);
    const d = this.docs.get(id);
    if (!d) throw new ApiError(404, 'not-found');
    return Promise.resolve(structuredClone(d));
  }

  async createDocument(id: string, doc: Doc, themeId: string | null): Promise<DocMeta> {
    this.enter(`create ${id}`);
    if (this.refuseWith) throw this.refuseWith;
    if (this.deleted.has(id)) throw new ApiError(409, 'id-taken');
    const cur = this.docs.get(id);
    if (cur) {
      if (JSON.stringify(cur.doc) === JSON.stringify(doc)) return Promise.resolve(cur.meta);
      throw new ApiError(409, 'conflict', { meta: cur.meta, body: cur.doc });
    }
    const meta = this.meta(id, doc, themeId, 1, this.clock.toISOString());
    this.docs.set(id, { meta, doc: structuredClone(doc) });
    this.leave();
    return Promise.resolve(meta);
  }

  async saveDocument(id: string, revision: number, doc: Doc): Promise<DocMeta> {
    this.enter(`save ${id} @${revision}`);
    if (this.refuseWith) throw this.refuseWith;
    const cur = this.docs.get(id);
    if (!cur) throw new ApiError(404, 'not-found');
    if (cur.meta.revision !== revision) {
      throw new ApiError(409, 'conflict', { meta: cur.meta, body: cur.doc });
    }
    const meta = this.meta(id, doc, cur.meta.themeId, revision + 1, cur.meta.createdAt);
    this.docs.set(id, { meta, doc: structuredClone(doc) });
    this.leave();
    return Promise.resolve(meta);
  }

  async deleteDocument(id: string): Promise<void> {
    this.enter(`delete ${id}`);
    this.docs.delete(id);
    this.deleted.add(id);
    return Promise.resolve();
  }

  async moveDocument(id: string, themeId: string | null): Promise<DocMeta> {
    this.enter(`move ${id} ${String(themeId)}`);
    if (this.refuseWith) throw this.refuseWith;
    const cur = this.docs.get(id);
    if (!cur) throw new ApiError(404, 'not-found');
    // Like the Worker: theme is list metadata, no new revision and the same date.
    const meta = { ...cur.meta, themeId };
    this.docs.set(id, { ...cur, meta });
    this.leave();
    return Promise.resolve(meta);
  }
  duplicateDocument(): Promise<DocMeta> {
    throw new Error('not used');
  }
  listThemes(): Promise<Theme[]> {
    throw new Error('not used');
  }
  createTheme(): Promise<Theme> {
    throw new Error('not used');
  }
  renameTheme(): Promise<Theme> {
    throw new Error('not used');
  }
  orderThemes(): Promise<Theme[]> {
    throw new Error('not used');
  }
  deleteTheme(): Promise<void> {
    throw new Error('not used');
  }
  backup(): Promise<Backup> {
    throw new Error('not used');
  }
  restore(): Promise<RestoreResult> {
    throw new Error('not used');
  }
}

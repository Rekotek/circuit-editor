import type { Doc } from '../model/document.ts';
import type { PushResult, SyncEngine } from './sync.ts';

/**
 * Save status of the open document (SPEC §6): «Сохраняется…», «Сохранено»,
 * «Сохранено только на этом компьютере — нет связи», «Конфликт: сохранено копией».
 */
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error';

export interface SessionOptions {
  readonly onStatus: (s: SaveStatus) => void;
  /** The local version became a new document: the editor goes on in it under the new title. */
  readonly onConflict: (r: Extract<PushResult, { kind: 'conflict' }>) => void;
  /** The server refused the save: the error, before the status becomes `error`. */
  readonly onRefused?: (error: unknown) => void;
  /** Autosave delay after the last finished command (SPEC §6: ~1.5 s). */
  readonly delayMs?: number;
  /** How often an unsent change is tried again while there is no connection. */
  readonly retryMs?: number;
}

/**
 * Autosave of one open document: every change goes to the cache at once (a closed tab loses
 * nothing) and to the server after a pause. "Saved" is reported only after the server's answer.
 */
export class DocSession {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private local: Promise<void> = Promise.resolve();
  private status: SaveStatus = 'idle';
  /** The last change could not even be kept on this computer. */
  private localFailed = false;
  private disposed = false;
  private docId: string;

  constructor(
    private readonly engine: SyncEngine,
    id: string,
    private readonly opts: SessionOptions,
  ) {
    this.docId = id;
  }

  get id(): string {
    return this.docId;
  }

  private set(status: SaveStatus): void {
    if (this.disposed || status === this.status) return;
    this.status = status;
    this.opts.onStatus(status);
  }

  /** The document opened from the cache without a connection, or with unsent changes. */
  start(state: { offline: boolean; dirty: boolean }): void {
    if (state.dirty) void this.flush();
    else if (state.offline) this.set('offline');
    else this.set('saved');
  }

  schedule(doc: Doc): void {
    const id = this.docId;
    this.local = this.local
      .then(() => this.engine.saveLocal(id, doc))
      .then(
        () => {
          this.localFailed = false;
        },
        (e: unknown) => {
          console.warn('Local save failed', e);
          this.localFailed = true;
        },
      );
    // Without a connection the honest status stays "only on this computer".
    if (this.status !== 'offline') this.set('saving');
    this.arm(this.opts.delayMs ?? 1500);
  }

  private arm(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  /** Send now whatever waits (page hide, leaving the editor, tests). */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.local;
    if (this.localFailed) {
      // Nothing was queued, so nothing would be sent: "saved" would be a lie.
      this.set('error');
      return;
    }
    const r = await this.engine.push(this.docId);
    // Nobody is listening any more: a conflict stays with the engine for the next page to show.
    if (this.disposed) return;
    switch (r.kind) {
      case 'saved':
        // A change made during this flush armed the timer again: it is not on the server yet,
        // whether the engine saw it in time (`pending`) or it was queued just after.
        if (this.timer !== undefined) return;
        if (r.pending) this.arm(0);
        else this.set('saved');
        return;
      case 'offline':
        this.set('offline');
        if (this.timer === undefined) this.arm(this.opts.retryMs ?? 5000);
        return;
      case 'conflict':
        this.docId = r.id;
        this.set('conflict');
        this.engine.acknowledge(r);
        this.opts.onConflict(r);
        return;
      case 'error':
        console.error('Save refused by the server', r.error);
        this.engine.acknowledge(r);
        this.opts.onRefused?.(r.error);
        this.set('error');
        return;
    }
  }

  /** The connection is back (the browser's `online` event). */
  retryNow(): void {
    if (this.status === 'offline') void this.flush();
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
  }
}

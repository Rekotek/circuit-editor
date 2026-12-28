import type { Doc } from '../model/document.ts';
import type { Command } from './commands.ts';

/**
 * Undo history. One entry per finished command (one finished mouse operation = one step,
 * SPEC §2.4). Undo returns the very document that existed before the command.
 */
export class History {
  private past: Doc[] = [];
  private future: Doc[] = [];
  private current: Doc;

  constructor(doc: Doc) {
    this.current = doc;
  }

  get doc(): Doc {
    return this.current;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Apply a command; throws (and changes nothing) when the command rejects its input. */
  run(cmd: Command): Doc {
    return this.push(cmd(this.current));
  }

  /** Record an already computed next document (e.g. the last preview of a drag). */
  push(next: Doc): Doc {
    // A command that changed nothing is not a step, whether it returned the same object or an
    // equal copy (a field retyped with the same text).
    if (next === this.current || JSON.stringify(next) === JSON.stringify(this.current))
      return this.current;
    this.past.push(this.current);
    this.future = [];
    this.current = next;
    return next;
  }

  undo(): boolean {
    const prev = this.past.pop();
    if (!prev) return false;
    this.future.push(this.current);
    this.current = prev;
    return true;
  }

  redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.past.push(this.current);
    this.current = next;
    return true;
  }
}

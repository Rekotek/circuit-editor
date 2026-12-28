/** Keyboard shortcuts by physical key (ADR-011): KeyboardEvent.code, Mod = ⌘ on macOS, Ctrl elsewhere. */

export type KeyAction =
  | 'wire'
  | 'junction'
  | 'rotate'
  | 'mirror-x'
  | 'mirror-y'
  | 'escape'
  | 'delete'
  | 'undo'
  | 'redo'
  | 'copy'
  | 'paste'
  | 'duplicate'
  | 'select-all'
  | 'fit'
  | 'nudge-left'
  | 'nudge-right'
  | 'nudge-up'
  | 'nudge-down';

export interface KeyInput {
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly target: unknown;
}

interface Editable {
  tagName?: unknown;
  type?: unknown;
  isContentEditable?: unknown;
}

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range']);

/** Text fields keep their keys (CLAUDE.md, «Клавиши»). */
export function isTextInput(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false;
  const t = target as Editable;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  // A checkbox, a radio button or a button keeps the focus after a click but takes no text:
  // the editor's keys must go on working (Chromium focuses them, WebKit does not).
  if (tag === 'INPUT') return !NON_TEXT_INPUTS.has(typeof t.type === 'string' ? t.type : 'text');
  return tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
}

/** A radio button or a slider: no text, but the arrows are its own. */
function ownsArrows(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false;
  const t = target as Editable;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  return tag === 'INPUT' && (t.type === 'radio' || t.type === 'range');
}

/** The arrow keys' actions (ADR-033). */
export function isNudge(action: KeyAction): boolean {
  return action.startsWith('nudge-');
}

export function isMacPlatform(platform: string): boolean {
  return /Mac|iPhone|iPad/i.test(platform);
}

export function keyAction(e: KeyInput, isMac: boolean): KeyAction | null {
  if (isTextInput(e.target) || e.altKey) return null;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const otherMod = isMac ? e.ctrlKey : e.metaKey;
  if (otherMod) return null;
  if (mod) {
    if (e.code === 'KeyZ') return e.shiftKey ? 'redo' : 'undo';
    if (e.code === 'KeyY' && !isMac && !e.shiftKey) return 'redo';
    if (e.code === 'Digit0' || e.code === 'Numpad0') return 'fit';
    if (e.shiftKey) return null;
    if (e.code === 'KeyC') return 'copy';
    if (e.code === 'KeyV') return 'paste';
    if (e.code === 'KeyD') return 'duplicate';
    if (e.code === 'KeyA') return 'select-all';
    return null;
  }
  if (e.shiftKey) return null;
  switch (e.code) {
    case 'KeyW':
      return 'wire';
    case 'KeyJ':
      return 'junction';
    case 'KeyR':
      return 'rotate';
    case 'KeyX':
      return 'mirror-x';
    case 'KeyY':
      return 'mirror-y';
    case 'Escape':
      return 'escape';
    case 'Delete':
    case 'Backspace':
      return 'delete';
    // Arrows move the selection by a grid step (ADR-033).
    case 'ArrowLeft':
      return ownsArrows(e.target) ? null : 'nudge-left';
    case 'ArrowRight':
      return ownsArrows(e.target) ? null : 'nudge-right';
    case 'ArrowUp':
      return ownsArrows(e.target) ? null : 'nudge-up';
    case 'ArrowDown':
      return ownsArrows(e.target) ? null : 'nudge-down';
    default:
      return null;
  }
}

/** Enter in a text field, by physical key (main or numeric keypad). */
export function isEnter(code: string): boolean {
  return code === 'Enter' || code === 'NumpadEnter';
}

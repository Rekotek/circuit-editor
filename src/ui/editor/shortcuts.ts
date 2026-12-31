import type { KeyAction } from '../../editor/keys.ts';
import { ui } from '../strings.ts';

const S = ui.editor.shortcuts;

/** A key press the editor reacts to (`keyAction`), by physical key (ADR-011). */
export interface Press {
  readonly action: KeyAction;
  readonly code: string;
  readonly mod?: boolean;
  readonly shift?: boolean;
}

export interface Shortcut {
  readonly label: string;
  /** Presses, or words for what is not a single key press (the mouse, a held key). */
  readonly keys: readonly (Press | string)[];
}

export interface ShortcutGroup {
  readonly title: string;
  readonly rows: readonly Shortcut[];
}

/** The keys of SPEC §2.6, as the author's system names them. */
export function shortcutGroups(isMac: boolean): readonly ShortcutGroup[] {
  return [
    {
      title: S.tools,
      rows: [
        { label: S.wire, keys: [{ action: 'wire', code: 'KeyW' }] },
        { label: S.slanted, keys: [isMac ? S.holdOption : S.holdAlt] },
        { label: S.junction, keys: [{ action: 'junction', code: 'KeyJ' }] },
        { label: S.escape, keys: [{ action: 'escape', code: 'Escape' }] },
        { label: S.finish, keys: [S.space, S.rightButton] },
      ],
    },
    {
      title: S.edit,
      rows: [
        { label: S.rotate, keys: [{ action: 'rotate', code: 'KeyR' }] },
        {
          label: S.mirror,
          keys: [
            { action: 'mirror-x', code: 'KeyX' },
            { action: 'mirror-y', code: 'KeyY' },
          ],
        },
        {
          label: S.nudge,
          keys: [
            { action: 'nudge-left', code: 'ArrowLeft' },
            { action: 'nudge-right', code: 'ArrowRight' },
            { action: 'nudge-up', code: 'ArrowUp' },
            { action: 'nudge-down', code: 'ArrowDown' },
          ],
        },
        {
          label: S.delete,
          keys: [
            { action: 'delete', code: 'Delete' },
            { action: 'delete', code: 'Backspace' },
          ],
        },
        { label: S.copy, keys: [{ action: 'copy', code: 'KeyC', mod: true }] },
        { label: S.paste, keys: [{ action: 'paste', code: 'KeyV', mod: true }] },
        { label: S.duplicate, keys: [{ action: 'duplicate', code: 'KeyD', mod: true }] },
        { label: S.selectAll, keys: [{ action: 'select-all', code: 'KeyA', mod: true }] },
        { label: S.undo, keys: [{ action: 'undo', code: 'KeyZ', mod: true }] },
        {
          label: S.redo,
          keys: [
            { action: 'redo', code: 'KeyZ', mod: true, shift: true },
            ...(isMac ? [] : [{ action: 'redo', code: 'KeyY', mod: true } as const]),
          ],
        },
      ],
    },
    {
      title: S.view,
      rows: [
        { label: S.fit, keys: [{ action: 'fit', code: 'Digit0', mod: true }] },
        { label: S.pan, keys: [S.spaceDrag] },
      ],
    },
  ];
}

const CAPS: Readonly<Record<string, string>> = {
  Escape: 'Esc',
  Delete: 'Delete',
  Backspace: 'Backspace',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
};

/** «⌘⇧Z» on macOS, «Ctrl+Shift+Z» elsewhere. */
export function pressLabel(key: Press | string, isMac: boolean): string {
  if (typeof key === 'string') return key;
  const cap = CAPS[key.code] ?? key.code.replace(/^(Key|Digit)/, '');
  if (isMac) return `${key.mod ? '⌘' : ''}${key.shift ? '⇧' : ''}${cap}`;
  return `${key.mod ? 'Ctrl+' : ''}${key.shift ? 'Shift+' : ''}${cap}`;
}

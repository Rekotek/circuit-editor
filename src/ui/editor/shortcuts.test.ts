import { describe, expect, it } from 'vitest';
import { keyAction, type KeyAction } from '../../editor/keys.ts';
import { pressLabel, shortcutGroups, type Press } from './shortcuts.ts';

/** Every action there is: a new one does not compile here until it is added. */
const ALL: Record<KeyAction, true> = {
  wire: true,
  junction: true,
  rotate: true,
  'mirror-x': true,
  'mirror-y': true,
  escape: true,
  delete: true,
  undo: true,
  redo: true,
  copy: true,
  paste: true,
  duplicate: true,
  'select-all': true,
  fit: true,
  'nudge-left': true,
  'nudge-right': true,
  'nudge-up': true,
  'nudge-down': true,
};

const presses = (isMac: boolean): Press[] =>
  shortcutGroups(isMac)
    .flatMap((g) => g.rows)
    .flatMap((r) => r.keys)
    .filter((k) => typeof k !== 'string');

describe.each([
  ['macOS', true],
  ['Windows', false],
])('the window with the keys on %s', (_name, isMac) => {
  it('every key does what the window says', () => {
    for (const p of presses(isMac)) {
      const event = {
        code: p.code,
        metaKey: isMac && p.mod === true,
        ctrlKey: !isMac && p.mod === true,
        shiftKey: p.shift === true,
        altKey: false,
        target: null,
      };
      expect(keyAction(event, isMac), pressLabel(p, isMac)).toBe(p.action);
    }
  });

  it('no action is missing', () => {
    expect(new Set(presses(isMac).map((p) => p.action))).toEqual(new Set(Object.keys(ALL)));
  });
});

it('names keys the way the system does', () => {
  const redo: Press = { action: 'redo', code: 'KeyZ', mod: true, shift: true };
  expect(pressLabel(redo, true)).toBe('⌘⇧Z');
  expect(pressLabel(redo, false)).toBe('Ctrl+Shift+Z');
  expect(pressLabel({ action: 'fit', code: 'Digit0', mod: true }, true)).toBe('⌘0');
});

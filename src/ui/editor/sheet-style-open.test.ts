import { expect, it } from 'vitest';
import { loadSheetStyleOpen, parseSheetStyleOpen, saveSheetStyleOpen } from './sheet-style-open.ts';

it('«Оформление» is folded until it was opened', () => {
  expect(parseSheetStyleOpen(null)).toBe(false);
  expect(parseSheetStyleOpen('folded')).toBe(false);
  expect(parseSheetStyleOpen('?')).toBe(false);
  expect(parseSheetStyleOpen('open')).toBe(true);
});

it('without a storage it stays folded and nothing fails', () => {
  expect(loadSheetStyleOpen()).toBe(false);
  expect(() => saveSheetStyleOpen(true)).not.toThrow();
});

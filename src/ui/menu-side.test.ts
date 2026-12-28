import { describe, expect, it } from 'vitest';
import { menuSide } from './menu-side.ts';

describe('menuSide', () => {
  it('opens down when the menu fits below', () => {
    expect(menuSide({ top: 100, bottom: 130 }, 200, 900)).toBe('down');
  });
  it('opens up when it does not fit below but fits above', () => {
    expect(menuSide({ top: 800, bottom: 830 }, 200, 900)).toBe('up');
  });
  it('opens down when it fits nowhere and below is larger', () => {
    expect(menuSide({ top: 300, bottom: 330 }, 700, 900)).toBe('down');
  });
  it('opens up when it fits nowhere and above is larger', () => {
    expect(menuSide({ top: 600, bottom: 630 }, 500, 900)).toBe('up');
  });
});

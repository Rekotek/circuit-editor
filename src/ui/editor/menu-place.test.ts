import { describe, expect, it } from 'vitest';
import { MENU_EDGE, menuStart } from './menu-place.ts';

describe('context menu placement (ADR-048)', () => {
  it('opens at the pointer when it fits', () => {
    expect(menuStart(100, 200, 800, 0)).toBe(100);
    expect(menuStart(596, 200, 800, 0)).toBe(596);
  });

  it('opens on the other side of the pointer near the far edge', () => {
    // Mouse at 700: the menu ends at the pointer.
    expect(menuStart(700, 200, 800, 0)).toBe(500);
  });

  it('a finger menu stays a gap away from the finger on either side', () => {
    const gap = 24;
    const finger = 700;
    const start = menuStart(finger + gap, 200, 800, gap);
    // The whole menu is left of the finger, the gap kept: the lift cannot land on an item.
    expect(start + 200).toBe(finger - gap);
  });

  it('never leaves the canvas', () => {
    expect(menuStart(-20, 200, 800, 0)).toBe(MENU_EDGE);
    expect(menuStart(150, 200, 260, 0)).toBe(MENU_EDGE);
    expect(menuStart(790, 200, 800, 24)).toBeLessThanOrEqual(800 - 200 - MENU_EDGE);
  });
});

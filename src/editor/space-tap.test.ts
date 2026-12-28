import { describe, expect, it } from 'vitest';
import { SpaceTap } from './space-tap.ts';

describe('SpaceTap (ADR-027)', () => {
  it('press and release with no mouse button is a tap', () => {
    const t = new SpaceTap();
    t.spaceDown();
    expect(t.spaceUp()).toBe(true);
    // A second release without a press is not.
    expect(t.spaceUp()).toBe(false);
  });

  it('a mouse press while Space is held (panning) is not a tap', () => {
    const t = new SpaceTap();
    t.spaceDown();
    t.pointerDown();
    t.pointerUp();
    expect(t.spaceUp()).toBe(false);
  });

  it('Space pressed during a drag is not a tap, the next one after release is', () => {
    const t = new SpaceTap();
    t.pointerDown();
    t.spaceDown();
    expect(t.spaceUp()).toBe(false);
    t.pointerUp();
    t.spaceDown();
    expect(t.spaceUp()).toBe(true);
  });

  it('losing the window focus forgets the press and the held button', () => {
    const t = new SpaceTap();
    t.pointerDown();
    t.reset();
    t.spaceDown();
    t.reset();
    expect(t.spaceUp()).toBe(false);
    t.spaceDown();
    expect(t.spaceUp()).toBe(true);
  });
});

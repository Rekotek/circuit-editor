import { describe, expect, it } from 'vitest';
import { applyView, touchRadii, TouchGesture, type GestureAction } from './touch-gesture.ts';
import { toScreen, toSheet, type Viewport } from './viewport.ts';

const P = (x: number, y: number) => ({ x, y });

describe('TouchGesture: one finger', () => {
  it('a press and a release without a move is a tap at the press point', () => {
    const g = new TouchGesture();
    expect(g.down(1, P(100, 100), false)).toEqual([]);
    expect(g.waiting(1)).toBe(true);
    expect(g.fingers()).toBe(1);
    expect(g.move(1, P(104, 103))).toEqual([]);
    expect(g.up(1)).toEqual([{ kind: 'tap', at: P(100, 100) }]);
    expect(g.waiting(1)).toBe(false);
    expect(g.fingers()).toBe(0);
  });

  it('a move past 10 px on what is not selected pans the sheet', () => {
    const g = new TouchGesture();
    g.down(1, P(100, 100), false);
    expect(g.move(1, P(115, 100))).toEqual([{ kind: 'pan', dx: 15, dy: 0 }]);
    expect(g.move(1, P(120, 90))).toEqual([{ kind: 'pan', dx: 5, dy: -10 }]);
    expect(g.up(1)).toEqual([]);
  });

  it('a move past 10 px on a selected object drags it from the press point', () => {
    const g = new TouchGesture();
    g.down(1, P(100, 100), true);
    expect(g.move(1, P(100, 112))).toEqual([
      { kind: 'dragStart', at: P(100, 100) },
      { kind: 'dragMove', at: P(100, 112) },
    ]);
    expect(g.move(1, P(100, 130))).toEqual([{ kind: 'dragMove', at: P(100, 130) }]);
    expect(g.up(1)).toEqual([{ kind: 'dragEnd' }]);
  });

  it('a drag the editor refused goes on as a pan', () => {
    const g = new TouchGesture();
    g.down(1, P(100, 100), true);
    g.move(1, P(100, 112));
    g.toPan(1);
    expect(g.move(1, P(100, 120))).toEqual([{ kind: 'pan', dx: 0, dy: 8 }]);
    expect(g.up(1)).toEqual([]);
  });

  it('a long press fires once, and the release after it is not a tap', () => {
    const g = new TouchGesture();
    g.down(1, P(50, 60), false);
    expect(g.longPress(1)).toEqual([{ kind: 'longPress', at: P(50, 60) }]);
    expect(g.longPress(1)).toEqual([]);
    expect(g.move(1, P(90, 60))).toEqual([]);
    expect(g.up(1)).toEqual([]);
  });

  it('a long press after the finger moved away does nothing', () => {
    const g = new TouchGesture();
    g.down(1, P(50, 60), false);
    g.move(1, P(80, 60));
    expect(g.waiting(1)).toBe(false);
    expect(g.longPress(1)).toEqual([]);
  });

  it('pointercancel during a drag rolls it back; no tap after a cancelled press', () => {
    const g = new TouchGesture();
    g.down(1, P(0, 0), true);
    g.move(1, P(30, 0));
    expect(g.cancel(1)).toEqual([{ kind: 'cancelDrag' }]);
    g.down(2, P(0, 0), false);
    expect(g.cancel(2)).toEqual([]);
    expect(g.up(2)).toEqual([]);
  });
});

describe('TouchGesture: two fingers', () => {
  it('a second finger cancels the drag of the first and starts a pinch', () => {
    const g = new TouchGesture();
    g.down(1, P(100, 100), true);
    g.move(1, P(100, 120));
    expect(g.down(2, P(200, 120), false)).toEqual([{ kind: 'cancelDrag' }]);
    // Nothing of the first finger comes back: no drag move, no drag end, no tap.
    const acts = [...g.move(1, P(90, 120)), ...g.up(2), ...g.up(1)];
    expect(acts.every((a) => a.kind === 'pinch' || a.kind === 'pan')).toBe(true);
  });

  it('a second finger during a pending press: no tap, no long press', () => {
    const g = new TouchGesture();
    g.down(1, P(100, 100), false);
    expect(g.down(2, P(150, 100), false)).toEqual([]);
    expect(g.longPress(1)).toEqual([]);
    expect(g.up(2)).toEqual([]);
    expect(g.up(1)).toEqual([]);
  });

  it('a pinch zooms around the midpoint and pans with it', () => {
    const g = new TouchGesture();
    g.down(1, P(100, 100), false);
    g.down(2, P(200, 100), false);
    // Fingers spread to 2.2 times the distance, the midpoint moves 60 px right.
    const acts = g.move(2, P(320, 100));
    expect(acts).toEqual([{ kind: 'pinch', at: P(210, 100), dx: 60, dy: 0, factor: 220 / 100 }]);
  });

  it('the sheet point under the midpoint stays under it', () => {
    const g = new TouchGesture();
    let v: Viewport = { scale: 0.05, ox: 30, oy: 40 };
    g.down(1, P(100, 100), false);
    g.down(2, P(200, 140), false);
    const under = toSheet(v, P(150, 120));
    const steps: [number, { x: number; y: number }][] = [
      [1, P(80, 90)],
      [2, P(260, 170)],
      [1, P(60, 60)],
    ];
    for (const [id, p] of steps) for (const a of g.move(id, p)) v = applyView(v, a);
    const mid = P((60 + 260) / 2, (60 + 170) / 2);
    const s = toScreen(v, under);
    expect(s.x).toBeCloseTo(mid.x, 6);
    expect(s.y).toBeCloseTo(mid.y, 6);
  });

  it('after one of two fingers lifts, the other only pans: no tap, no drag', () => {
    const g = new TouchGesture();
    g.down(1, P(100, 100), true);
    g.down(2, P(200, 100), false);
    expect(g.up(2)).toEqual([]);
    expect(g.move(1, P(103, 100))).toEqual([{ kind: 'pan', dx: 3, dy: 0 }]);
    expect(g.up(1)).toEqual([]);
    // The next press starts afresh.
    g.down(3, P(10, 10), false);
    expect(g.up(3)).toEqual([{ kind: 'tap', at: P(10, 10) }]);
  });

  it('reset forgets a finger whose release was lost: the next touch is one finger again', () => {
    const g = new TouchGesture();
    g.down(1, P(0, 0), false);
    g.reset();
    g.down(2, P(10, 10), false);
    expect(g.up(2)).toEqual([{ kind: 'tap', at: P(10, 10) }]);
  });

  it('a third finger is ignored', () => {
    const g = new TouchGesture();
    g.down(1, P(0, 0), false);
    g.down(2, P(100, 0), false);
    expect(g.down(3, P(50, 50), false)).toEqual([]);
    expect(g.move(3, P(70, 70))).toEqual([]);
    expect(g.up(3)).toEqual([]);
  });
});

describe('applyView', () => {
  it('pans by a pan action and leaves the view for other actions', () => {
    const v: Viewport = { scale: 0.1, ox: 0, oy: 0 };
    expect(applyView(v, { kind: 'pan', dx: 5, dy: -3 })).toEqual({ scale: 0.1, ox: 5, oy: -3 });
    const tap: GestureAction = { kind: 'tap', at: P(1, 1) };
    expect(applyView(v, tap)).toBe(v);
  });
});

describe('touchRadii', () => {
  it('a pin reaches 2.5 mm on screen, between 9 and 16 px; the rest are fixed px', () => {
    const small = 0.02; // 2.5 mm = 5 px
    expect(touchRadii(small).pin * small).toBeCloseTo(9, 9);
    const mid = 0.05; // 2.5 mm = 12.5 px
    expect(touchRadii(mid).pin * mid).toBeCloseTo(12.5, 9);
    const big = 0.2; // 2.5 mm = 50 px
    expect(touchRadii(big).pin * big).toBeCloseTo(16, 9);
    expect(touchRadii(big).wire * big).toBeCloseTo(12, 9);
    expect(touchRadii(big).part * big).toBeCloseTo(8, 9);
    expect(touchRadii(big).text * big).toBeCloseTo(12, 9);
  });
});

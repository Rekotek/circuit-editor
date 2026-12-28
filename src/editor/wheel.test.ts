import { describe, expect, it } from 'vitest';
import fixture from './wheel.fixture.json' with { type: 'json' };
import { wheelAction, type WheelInput } from './wheel.ts';

/** The fixture stores flat triples: deltaX, deltaY, ctrlKey (0/1). */
function events(flat: readonly number[]): WheelInput[] {
  const out: WheelInput[] = [];
  for (let i = 0; i < flat.length; i += 3)
    out.push({
      deltaX: flat[i] ?? 0,
      deltaY: flat[i + 1] ?? 0,
      deltaMode: 0,
      ctrlKey: flat[i + 2] === 1,
      metaKey: false,
    });
  return out;
}
const wheel = (deltaY: number, more: Partial<WheelInput> = {}): WheelInput => ({
  deltaX: 0,
  deltaY,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  ...more,
});
const mouseEvents = (list: WheelInput[], isMac: boolean): number =>
  list.filter((e) => {
    const a = wheelAction(e, isMac);
    return a.kind === 'zoom' && a.source === 'mouse';
  }).length;

describe('wheel on a Mac, the author’s recordings (ADR-039)', () => {
  for (const browser of ['safari', 'chrome'] as const) {
    const rec = fixture[browser];
    it(`${browser}: a two-finger scroll, slow or fast, never zooms as a mouse wheel`, () => {
      expect(mouseEvents(events(rec.trackpadSlow), true)).toBe(0);
      expect(mouseEvents(events(rec.trackpadFast), true)).toBe(0);
    });
    it(`${browser}: a pinch zooms as a pinch, the fingers' drift pans`, () => {
      const list = events(rec.pinch);
      expect(mouseEvents(list, true)).toBe(0);
      for (const e of list.filter((x) => x.ctrlKey))
        expect(wheelAction(e, true)).toMatchObject({ kind: 'zoom', source: 'pinch' });
    });
    it(`${browser}: every event of the mouse wheel zooms`, () => {
      const list = events(rec.mouseWheel);
      expect(list.length).toBeGreaterThan(50);
      expect(mouseEvents(list, true)).toBe(list.length);
    });
    it(`${browser}: the wheel away from the user zooms in, towards — out`, () => {
      for (const e of events(rec.mouseWheel)) {
        const a = wheelAction(e, true);
        if (a.kind !== 'zoom') throw new Error('not a zoom');
        expect(a.factor > 1).toBe(e.deltaY < 0);
      }
    });
  }

  it('one notch of the wheel, slow or flicked, stays a moderate step', () => {
    // Two series from the Chrome recording: a slow notch and a flicked one.
    const notch = (dys: number[]) =>
      dys.reduce((k, dy) => {
        const a = wheelAction(wheel(dy), true);
        return a.kind === 'zoom' ? k * a.factor : k;
      }, 1);
    const slow = notch([-4.000244140625, -36.8]);
    const flick = notch([-4.000244140625, -41.4, -168.3, -221.5, -250.5, -266.6]);
    expect(slow).toBeGreaterThan(1.08);
    expect(slow).toBeLessThan(1.25);
    expect(flick).toBeGreaterThan(slow);
    expect(flick).toBeLessThan(2.5);
  });

  it('a two-finger scroll pans by its deltas', () => {
    expect(wheelAction(wheel(-55, { deltaX: 2 }), true)).toEqual({ kind: 'pan', dx: -2, dy: 55 });
    expect(wheelAction(wheel(-55), true).kind).toBe('pan');
    expect(wheelAction(wheel(3, { deltaX: -8 }), true)).toEqual({ kind: 'pan', dx: 8, dy: -3 });
  });
});

describe('wheel elsewhere: the rule is as before', () => {
  it('a notch of 100 px zooms by 15 %', () => {
    const a = wheelAction(wheel(-100), false);
    expect(a).toMatchObject({ kind: 'zoom', source: 'mouse' });
    if (a.kind === 'zoom') expect(a.factor).toBeCloseTo(Math.exp(0.15));
  });
  it('small or sideways deltas pan', () => {
    expect(wheelAction(wheel(12), false).kind).toBe('pan');
    expect(wheelAction(wheel(100, { deltaX: 3 }), false).kind).toBe('pan');
  });
  it('a wheel reporting lines zooms on every platform', () => {
    expect(wheelAction(wheel(3, { deltaMode: 1 }), false).kind).toBe('zoom');
    expect(wheelAction(wheel(3, { deltaMode: 1 }), true).kind).toBe('zoom');
  });
  it('Ctrl or ⌘ with the wheel zooms as a pinch', () => {
    expect(wheelAction(wheel(-10, { ctrlKey: true }), false)).toMatchObject({ source: 'pinch' });
    expect(wheelAction(wheel(-10, { metaKey: true }), true)).toMatchObject({ source: 'pinch' });
  });
});

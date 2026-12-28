import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  apply,
  applyLinear,
  compose,
  IDENTITY,
  invert,
  matrixEquals,
  MIRROR_X,
  MIRROR_Y,
  multiply,
  placement,
  rotate,
  scale,
  translate,
  type QuarterTurn,
} from './matrix.ts';

const turns: QuarterTurn[] = [0, 90, 180, 270];
const intPoint = fc.record({
  x: fc.integer({ min: -100_000, max: 100_000 }),
  y: fc.integer({ min: -100_000, max: 100_000 }),
});

describe('matrix', () => {
  it('rotate(90) turns right into down (clockwise on a Y-down page)', () => {
    expect(apply(rotate(90), { x: 1, y: 0 })).toEqual({ x: 0, y: 1 });
    expect(apply(rotate(180), { x: 1, y: 0 })).toEqual({ x: -1, y: 0 });
    expect(apply(rotate(270), { x: 1, y: 0 })).toEqual({ x: 0, y: -1 });
    expect(apply(rotate(0), { x: 3, y: 4 })).toEqual({ x: 3, y: 4 });
  });

  it('quarter-turn rotations have exact integer entries and no -0', () => {
    for (const t of turns) {
      const m = rotate(t);
      for (const v of [m.a, m.b, m.c, m.d, m.e, m.f]) {
        expect(Number.isInteger(v)).toBe(true);
        expect(Object.is(v, -0)).toBe(false);
      }
    }
  });

  it('four quarter turns give identity; rotations keep integer points integer', () => {
    fc.assert(
      fc.property(intPoint, fc.constantFrom(...turns), (p, t) => {
        const q = apply(rotate(t), p);
        expect(Number.isInteger(q.x) && Number.isInteger(q.y)).toBe(true);
        expect(compose(rotate(t), rotate(t), rotate(t), rotate(t))).toEqual(IDENTITY);
      }),
    );
  });

  it('rotate(a) then rotate(b) equals rotate(a+b)', () => {
    for (const a of turns)
      for (const b of turns) {
        const sum = ((a + b) % 360) as QuarterTurn;
        expect(matrixEquals(compose(rotate(a), rotate(b)), rotate(sum))).toBe(true);
      }
  });

  it('mirrors flip one axis and are involutions', () => {
    expect(apply(MIRROR_X, { x: 5, y: 7 })).toEqual({ x: -5, y: 7 });
    expect(apply(MIRROR_Y, { x: 5, y: 7 })).toEqual({ x: 5, y: -7 });
    expect(multiply(MIRROR_X, MIRROR_X)).toEqual(IDENTITY);
    // mirror Y = mirror X then rotate 180
    expect(matrixEquals(compose(MIRROR_X, rotate(180)), MIRROR_Y)).toBe(true);
  });

  it('compose applies steps in order', () => {
    const m = compose(translate(10, 0), scale(2));
    expect(apply(m, { x: 1, y: 1 })).toEqual({ x: 22, y: 2 });
  });

  it('placement is mirror → rotate → translate', () => {
    // Pin at (500, 0) on a part placed at (1000, 2000), mirrored, rotated 90°.
    const m = placement({ x: 1000, y: 2000, rotation: 90, mirror: true });
    // mirror: (-500, 0); rotate 90: (0, -500); translate: (1000, 1500)
    expect(apply(m, { x: 500, y: 0 })).toEqual({ x: 1000, y: 1500 });
    expect(applyLinear(m, { x: 500, y: 0 })).toEqual({ x: 0, y: -500 });
  });

  it('all 8 orientations are distinct', () => {
    const seen = new Set<string>();
    for (const mirror of [false, true])
      for (const rotation of turns) {
        const m = placement({ x: 0, y: 0, rotation, mirror });
        seen.add(`${m.a},${m.b},${m.c},${m.d}`);
      }
    expect(seen.size).toBe(8);
  });

  it('invert undoes a placement', () => {
    fc.assert(
      fc.property(
        intPoint,
        intPoint,
        fc.constantFrom(...turns),
        fc.boolean(),
        (p, o, rotation, mirror) => {
          const m = placement({ x: o.x, y: o.y, rotation, mirror });
          const back = apply(invert(m), apply(m, p));
          expect(back.x).toBeCloseTo(p.x, 9);
          expect(back.y).toBeCloseTo(p.y, 9);
        },
      ),
    );
  });
});

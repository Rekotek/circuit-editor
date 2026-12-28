import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Point } from '../units/index.ts';
import { isOrthogonalPath } from './geometry.ts';
import { isDegenerate, rerouteWire } from './reroute.ts';

const p = (x: number, y: number): Point => ({ x, y });

describe('rerouteWire (SPEC §2.4)', () => {
  it('step 2: the nearest corner shifts by the perpendicular part of the move only', () => {
    // End segment horizontal: (0,0)→(1000,0), then down to (1000,2000), then right to (3000,2000).
    const path = [p(0, 0), p(1000, 0), p(1000, 2000), p(3000, 2000)];
    const out = rerouteWire(path, { to: p(250, 500), axis: 'h' }, null);
    expect(out).toEqual([p(250, 500), p(1000, 500), p(1000, 2000), p(3000, 2000)]);
  });

  it('step 2 with a vertical end segment', () => {
    const path = [p(0, 0), p(0, 1000), p(2000, 1000)];
    expect(rerouteWire(path, { to: p(500, -250), axis: 'v' }, null)).toEqual([
      p(500, -250),
      p(500, 1000),
      p(2000, 1000),
    ]);
  });

  it('step 3: no corners, no longer orthogonal → one L-corner along the pin axis', () => {
    const path = [p(0, 0), p(2000, 0)];
    expect(rerouteWire(path, { to: p(0, 500), axis: 'h' }, null)).toEqual([
      p(0, 500),
      p(2000, 500),
      p(2000, 0),
    ]);
    expect(rerouteWire(path, { to: p(0, 500), axis: 'v' }, null)).toEqual([
      p(0, 500),
      p(0, 0),
      p(2000, 0),
    ]);
    // Free end: keeps the old orientation (horizontal).
    expect(rerouteWire(path, { to: p(0, 500), axis: null }, null)).toEqual([
      p(0, 500),
      p(2000, 500),
      p(2000, 0),
    ]);
  });

  it('a move along the segment needs no corner', () => {
    expect(rerouteWire([p(0, 0), p(2000, 0)], { to: p(500, 0), axis: 'h' }, null)).toEqual([
      p(500, 0),
      p(2000, 0),
    ]);
  });

  it('step 4: corners that end up on a straight line disappear', () => {
    const path = [p(0, 0), p(1000, 0), p(1000, 2000), p(3000, 2000)];
    expect(rerouteWire(path, { to: p(0, 2000), axis: 'h' }, null)).toEqual([
      p(0, 2000),
      p(3000, 2000),
    ]);
  });

  it('both ends moved by the same offset → the whole wire is translated', () => {
    const path = [p(0, 0), p(0, 1000), p(2000, 1000), p(2000, 0)];
    expect(
      rerouteWire(path, { to: p(250, 250), axis: 'v' }, { to: p(2250, 250), axis: 'v' }),
    ).toEqual(path.map((q) => p(q.x + 250, q.y + 250)));
  });

  it('collapsing onto the other end is reported as degenerate', () => {
    const out = rerouteWire([p(0, 0), p(2000, 0)], { to: p(2000, 0), axis: 'h' }, null);
    expect(isDegenerate(out)).toBe(true);
  });

  it('property: random orthogonal path, random grid move of one or both ends → orthogonal, ends in place', () => {
    const step = fc.integer({ min: -8, max: 8 }).filter((v) => v !== 0);
    const path = fc
      .tuple(
        fc.integer({ min: -10, max: 10 }),
        fc.integer({ min: -10, max: 10 }),
        fc.array(step, { minLength: 1, maxLength: 6 }),
        fc.boolean(),
      )
      .map(([x0, y0, steps, startH]) => {
        const pts = [p(x0 * 250, y0 * 250)];
        steps.forEach((s, i) => {
          const last = pts[pts.length - 1]!;
          const horizontal = (i % 2 === 0) === startH;
          pts.push(horizontal ? p(last.x + s * 250, last.y) : p(last.x, last.y + s * 250));
        });
        return pts;
      });
    const delta = fc.tuple(fc.integer({ min: -8, max: 8 }), fc.integer({ min: -8, max: 8 }));
    const axis = fc.constantFrom('h' as const, 'v' as const, null);
    fc.assert(
      fc.property(
        path,
        delta,
        axis,
        fc.option(fc.tuple(delta, axis), { nil: null }),
        (pts, [dx, dy], ax, other) => {
          const a = pts[0]!;
          const b = pts[pts.length - 1]!;
          const toA = p(a.x + dx * 250, a.y + dy * 250);
          const toB = other ? p(b.x + other[0][0] * 250, b.y + other[0][1] * 250) : b;
          const out = rerouteWire(
            pts,
            { to: toA, axis: ax },
            other ? { to: toB, axis: other[1] } : null,
          );
          expect(out[0]).toEqual(toA);
          expect(out[out.length - 1]).toEqual(toB);
          if (!isDegenerate(out)) expect(isOrthogonalPath(out)).toBe(true);
        },
      ),
      { numRuns: 2000 },
    );
  });
});

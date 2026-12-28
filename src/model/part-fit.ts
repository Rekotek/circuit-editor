import type { Point } from '../units/index.ts';
import type { Doc, Part, WireEnd } from './document.ts';
import { pinOutward, pinPosition, wirePoints } from './geometry.ts';
import { GRID } from './symbol.ts';

/**
 * Shift of a part that grew (ADR-031), so that no pin runs past the first corner or node of its
 * wire: a wire running on along the lead would turn back over it and stick out. The part slides
 * along its leads, on the grid, by the least distance that keeps every such pin short of its
 * corner or node (it may reach it: a pin on its node takes the node's place). `fits` is false
 * when no shift does that (the pins pull both ways): the part has no room at this size.
 * `before` — the document at the old size, `after` — at the new one; the part is the same.
 */
export function fitShift(before: Doc, after: Doc, part: Part): { shift: Point; fits: boolean } {
  const lo = { x: -Infinity, y: -Infinity };
  const hi = { x: Infinity, y: Infinity };
  for (const w of before.wires) {
    for (const [end, other, reversed] of [
      [w.a, w.b, false],
      [w.b, w.a, true],
    ] as const) {
      if (end.kind !== 'pin' || end.part !== part.id) continue;
      const pts = wirePoints(before, w);
      if (reversed) pts.reverse();
      const [p0, q] = pts;
      if (!p0 || !q) continue;
      // A wire straight to another pin: that pin may move too; a free end has no place to keep.
      if (pts.length === 2 && !isNode(other)) continue;
      const u = pinOutward(after, part, end.pin);
      const along = (q.x - p0.x) * u.x + (q.y - p0.y) * u.y;
      const across = (q.x - p0.x) * u.y - (q.y - p0.y) * u.x;
      if (across !== 0 || along <= 0) continue;
      const limit = along;
      const p1 = pinPosition(after, part, end.pin);
      const grown = (p1.x - p0.x) * u.x + (p1.y - p0.y) * u.y;
      // grown + t·u ≤ limit
      const room = limit - grown;
      if (u.x > 0) hi.x = Math.min(hi.x, room);
      if (u.x < 0) lo.x = Math.max(lo.x, -room);
      if (u.y > 0) hi.y = Math.min(hi.y, room);
      if (u.y < 0) lo.y = Math.max(lo.y, -room);
    }
  }
  const x = least(lo.x, hi.x);
  const y = least(lo.y, hi.y);
  return { shift: { x: x ?? 0, y: y ?? 0 }, fits: x !== null && y !== null };
}

const isNode = (e: WireEnd): boolean => e.kind === 'node';

/** The grid value nearest 0 in [lo, hi]; null when there is none. */
function least(lo: number, hi: number): number | null {
  if (lo <= 0 && 0 <= hi) return 0;
  const t = lo > 0 ? Math.ceil(lo / GRID) * GRID : Math.floor(hi / GRID) * GRID;
  return t >= lo && t <= hi ? t + 0 : null;
}

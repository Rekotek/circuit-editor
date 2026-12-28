import { samePoint } from '../model/geometry.ts';
import type { Point } from '../units/index.ts';

/** The first segment towards the cursor follows the larger component of the mouse offset. */
export function horizontalFirst(from: Point, cursor: Point): boolean {
  return Math.abs(cursor.x - from.x) >= Math.abs(cursor.y - from.y);
}

/**
 * Points of the wire being drawn: the fixed points, then an L-shaped leg to the cursor
 * (one corner unless the cursor is level with the last fixed point). With `slant` (Option/Alt
 * held, ADR-024) the leg is one straight segment at any angle.
 */
export function previewPath(fixed: readonly Point[], cursor: Point, slant = false): Point[] {
  const last = fixed[fixed.length - 1];
  if (!last) return [cursor];
  if (samePoint(last, cursor)) return [...fixed];
  if (slant || last.x === cursor.x || last.y === cursor.y) return [...fixed, cursor];
  const corner = horizontalFirst(last, cursor)
    ? { x: cursor.x, y: last.y }
    : { x: last.x, y: cursor.y };
  return [...fixed, corner, cursor];
}

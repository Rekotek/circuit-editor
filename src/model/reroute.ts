import type { Point } from '../units/index.ts';
import { isOrthogonalSegment, isSlanted, normalizePath, samePoint, type Axis } from './geometry.ts';

/** New position of a wire end; `axis` — the lead axis of the pin it sits on (null for a free end). */
export interface EndMove {
  readonly to: Point;
  readonly axis: Axis | null;
}

/** L-corner between p and q such that the segment leaving p runs along `axis`. */
function corner(p: Point, q: Point, axis: Axis): Point {
  return axis === 'h' ? { x: q.x, y: p.y } : { x: p.x, y: q.y };
}

/**
 * Move the first point of the path (SPEC §2.4, ADR-004):
 * 1. the end goes to its new position;
 * 2. with corners: the nearest corner shifts by the end's displacement perpendicular to the end
 *    segment (i.e. along the next segment), so the end segment keeps its orientation;
 * 3. without corners: if the segment is no longer orthogonal, one L-corner is inserted so that the
 *    segment at the moved end runs along the pin's lead axis (or the old orientation for a free end).
 * A slanted end segment (ADR-024) only follows the end: it changes its slope, nothing else moves.
 */
function moveFirst(points: readonly Point[], move: EndMove): Point[] {
  const [old, next, ...rest] = points;
  if (!old || !next) return [...points];
  const to = move.to;
  if (isSlanted(old, next)) return [to, next, ...rest];
  const wasHorizontal = old.y === next.y && old.x !== next.x;
  if (rest.length > 0) {
    const shifted = wasHorizontal ? { x: next.x, y: to.y } : { x: to.x, y: next.y };
    return [to, shifted, ...rest];
  }
  if (isOrthogonalSegment(to, next) || samePoint(to, next)) return [to, next];
  const axis = move.axis ?? (wasHorizontal ? 'h' : 'v');
  return [to, corner(to, next, axis), next];
}

/**
 * Any segment left diagonal (both ends moved) gets an L-corner, horizontal first. Segments that
 * were slanted before the move (`slanted[i]`, ADR-024) stay slanted.
 */
function fixDiagonals(points: readonly Point[], slanted: readonly boolean[]): Point[] {
  const out: Point[] = [];
  points.forEach((q, i) => {
    const p = points[i - 1];
    if (p && isSlanted(p, q) && !slanted[i - 1]) out.push(corner(p, q, 'h'));
    out.push(q);
  });
  return out;
}

/**
 * Re-route a wire whose ends moved. `points` — the wire's current points (end a, corners, end b).
 * When both ends move by the same offset (a wire between two pins of one moved part), the whole
 * wire is translated. The result is normalised; it may be degenerate (two equal points) — see
 * `isDegenerate`: the caller rejects such a move, unless both ends are pins of two parts (a
 * pin-to-pin joint, ADR-022).
 */
export function rerouteWire(
  points: readonly Point[],
  moveA: EndMove | null,
  moveB: EndMove | null,
): Point[] {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return [...points];
  if (moveA && moveB) {
    const dx = moveA.to.x - first.x;
    const dy = moveA.to.y - first.y;
    if (moveB.to.x - last.x === dx && moveB.to.y - last.y === dy) {
      return normalizePath(points.map((p) => ({ x: p.x + dx, y: p.y + dy })));
    }
  }
  let pts = [...points];
  if (moveA) pts = moveFirst(pts, moveA);
  if (moveB) pts = moveFirst(pts.reverse(), moveB).reverse();
  // moveFirst adds a point only to a wire without corners whose segment was orthogonal: then no
  // segment was slanted. Otherwise the segments keep their indices.
  const slanted =
    pts.length === points.length ? points.slice(1).map((q, i) => isSlanted(points[i] ?? q, q)) : [];
  return normalizePath(fixDiagonals(pts, slanted));
}

/** A wire that collapsed to a point (both ends coincide). */
export function isDegenerate(points: readonly Point[]): boolean {
  const [a, b] = points;
  return points.length === 2 && !!a && !!b && samePoint(a, b);
}

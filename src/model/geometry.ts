import { apply, applyLinear, placement, type Matrix, type Point } from '../units/index.ts';
import type { Doc, Part, Wire, WireEnd } from './document.ts';
import { sizedSymbol } from './part-size.ts';
import type { PinDef, PinDir, SymbolDef } from './symbol.ts';

export type Axis = 'h' | 'v';

const DIR_VECTOR: Record<PinDir, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

export function partTransform(part: Part): Matrix {
  return placement(part);
}

/** The definition the part is drawn and connected with: its snapshot at the document's part size. */
export function symbolOf(doc: Doc, part: Part): SymbolDef {
  const s = doc.symbols[part.symbol];
  if (!s) throw new Error(`Symbol snapshot ${part.symbol} missing`);
  return sizedSymbol(s, doc.style.partScale);
}

export function findPart(doc: Doc, id: string): Part {
  const p = doc.parts.find((q) => q.id === id);
  if (!p) throw new Error(`Part ${id} missing`);
  return p;
}

export function pinDef(doc: Doc, part: Part, pinId: string): PinDef {
  const pin = symbolOf(doc, part).pins.find((p) => p.id === pinId);
  if (!pin) throw new Error(`Pin ${part.id}:${pinId} missing`);
  return pin;
}

export function pinPosition(doc: Doc, part: Part, pinId: string): Point {
  return apply(partTransform(part), pinDef(doc, part, pinId).at);
}

/** Unit vector from the body out along the pin's lead on the sheet. */
export function pinOutward(doc: Doc, part: Part, pinId: string): Point {
  return applyLinear(partTransform(part), DIR_VECTOR[pinDef(doc, part, pinId).dir]);
}

/** Axis of the pin's lead on the sheet, after rotation and mirroring. */
export function pinAxis(doc: Doc, part: Part, pinId: string): Axis {
  const d = applyLinear(partTransform(part), DIR_VECTOR[pinDef(doc, part, pinId).dir]);
  return d.x !== 0 ? 'h' : 'v';
}

export function endPosition(doc: Doc, end: WireEnd): Point {
  switch (end.kind) {
    case 'pin':
      return pinPosition(doc, findPart(doc, end.part), end.pin);
    case 'node': {
      const n = doc.nodes.find((q) => q.id === end.node);
      if (!n) throw new Error(`Node ${end.node} missing`);
      return n.at;
    }
    case 'free':
      return end.at;
  }
}

/** All points of a wire: end a, bends, end b. */
export function wirePoints(doc: Doc, wire: Wire): Point[] {
  return [endPosition(doc, wire.a), ...wire.bends, endPosition(doc, wire.b)];
}

export const samePoint = (p: Point, q: Point): boolean => p.x === q.x && p.y === q.y;

/**
 * A pin-to-pin joint (ADR-022): a wire of zero length between two pins of different parts that
 * lie on one spot, made by the "Узел" tool. It connects and draws nothing; the only wire allowed
 * to have zero length. Moving a part apart turns it into an ordinary wire.
 */
export function isPinJoint(doc: Doc, wire: Wire): boolean {
  const { a, b } = wire;
  if (a.kind !== 'pin' || b.kind !== 'pin' || a.part === b.part || wire.bends.length > 0)
    return false;
  return samePoint(endPosition(doc, a), endPosition(doc, b));
}

/** A segment is valid when it is horizontal or vertical and not zero-length. */
export function isOrthogonalSegment(p: Point, q: Point): boolean {
  return (p.x === q.x) !== (p.y === q.y);
}

/** Consecutive point pairs of a path. */
export function segments(points: readonly Point[]): [Point, Point][] {
  const out: [Point, Point][] = [];
  points.forEach((q, i) => {
    const p = points[i - 1];
    if (p) out.push([p, q]);
  });
  return out;
}

export function isOrthogonalPath(points: readonly Point[]): boolean {
  return segments(points).every(([p, q]) => isOrthogonalSegment(p, q));
}

/** A slanted segment (ADR-024): neither horizontal nor vertical. */
export function isSlanted(p: Point, q: Point): boolean {
  return p.x !== q.x && p.y !== q.y;
}

/** A path with no zero-length segment: horizontal, vertical or slanted ones (ADR-024). */
export function hasNoZeroSegment(points: readonly Point[]): boolean {
  return segments(points).every(([p, q]) => !samePoint(p, q));
}

/**
 * Drop zero-length segments and corners that lie on a straight line with their neighbours
 * (including spikes that double back). The two end points are always kept.
 */
export function normalizePath(points: readonly Point[]): Point[] {
  let pts = [...points];
  for (;;) {
    const before = pts.length;
    // Zero-length segments: drop the inner point of each duplicate pair.
    const dedup: Point[] = [];
    pts.forEach((p, i) => {
      const last = dedup[dedup.length - 1];
      if (last && samePoint(last, p)) {
        if (i === pts.length - 1 && dedup.length > 1) dedup[dedup.length - 1] = p;
        else if (i === pts.length - 1) dedup.push(p); // both ends coincide: degenerate, keep both
        return;
      }
      dedup.push(p);
    });
    pts = dedup;
    // Collinear corners.
    for (let i = 1; i < pts.length - 1; i++) {
      const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
      if (!a || !b || !c) continue;
      // On one straight line, slanted ones included (ADR-024): exact in integers.
      if ((b.x - a.x) * (c.y - b.y) === (b.y - a.y) * (c.x - b.x)) {
        pts.splice(i, 1);
        break;
      }
    }
    if (pts.length === before) return pts;
  }
}

export interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Smallest box that holds all the points. */
export function boundsOf(points: readonly Point[]): Box {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/** Do two wire ends name the same pin, the same node, or the same free point? */
export function sameEnd(a: WireEnd, b: WireEnd): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Bounding box of the symbol graphics and pins on the sheet. */
export function partBounds(doc: Doc, part: Part): Box {
  const s = symbolOf(doc, part);
  const m = partTransform(part);
  const pts: Point[] = s.pins.map((p) => p.at);
  for (const g of s.graphics) {
    switch (g.kind) {
      case 'line':
        pts.push(g.from, g.to);
        break;
      case 'polyline':
        pts.push(...g.points);
        break;
      case 'circle':
        pts.push(
          { x: g.center.x - g.r, y: g.center.y - g.r },
          { x: g.center.x + g.r, y: g.center.y + g.r },
        );
        break;
      case 'rect':
        pts.push({ x: g.x, y: g.y }, { x: g.x + g.w, y: g.y + g.h });
        break;
      case 'sign':
      case 'text':
        pts.push(g.at);
        break;
    }
  }
  return boundsOf(pts.map((p) => apply(m, p)));
}

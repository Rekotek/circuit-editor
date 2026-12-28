import type { Doc, WireEnd } from '../model/document.ts';
import { isSlanted, normalizePath, samePoint, wirePoints } from '../model/geometry.ts';
import { isDegenerate } from '../model/reroute.ts';
import { slideJunctions } from '../model/slide.ts';
import { nodeEnds, pointsFrom } from '../model/topology.ts';
import { isHmm, type Point } from '../units/index.ts';
import { CommandError, type Command } from './commands.ts';
import { connectWire, type WireTarget } from './wires.ts';

/** Unit direction of p → q. */
const dir = (p: Point, q: Point): Point => ({ x: Math.sign(q.x - p.x), y: Math.sign(q.y - p.y) });

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

/** Exact direction of p → q, reduced: two slanted segments match only at the same slope. */
const heading = (p: Point, q: Point): Point => {
  const [x, y] = [q.x - p.x, q.y - p.y];
  const g = gcd(x, y) || 1;
  return { x: x / g, y: y / g };
};

/**
 * Does the wire leave one of its nodes on top of another wire of that node (same first
 * direction)? Such a path hides a branch under the bus and is refused.
 */
function overlapsAtNode(doc: Doc, wireId: string): boolean {
  for (const [, ends] of nodeEnds(doc)) {
    const mine = ends.filter((e) => e.wire.id === wireId);
    if (mine.length === 0) continue;
    const first = ends.map((e) => {
      const path = pointsFrom(doc, e.wire, e.side);
      const [a, b] = path;
      return a && b ? heading(a, b) : null;
    });
    for (let i = 0; i < ends.length; i++)
      for (let j = i + 1; j < ends.length; j++) {
        const [u, v] = [first[i], first[j]];
        const touches = ends[i]?.wire.id === wireId || ends[j]?.wire.id === wireId;
        if (touches && u && v && u.x === v.x && u.y === v.y) return true;
      }
  }
  return false;
}

/**
 * Drag segment `index` of a wire across its own axis (SPEC §2.4, ADR-019). The offset along the
 * segment is ignored. The neighbouring corners move with the segment; a free end moves too; an
 * end on a pin or a node stays and gets a jog. A T-junction on a straight bus then slides to the
 * jog (SPEC §2.4, step 5). A neighbour shrunk to nothing disappears. A move that makes the wire
 * double back on itself, or leaves it running on top of another wire at a node, is refused with `CommandError`. A zero offset across the
 * segment returns the same document.
 */
export function moveSegment(wireId: string, index: number, dx: number, dy: number): Command {
  return (doc) => {
    if (!isHmm(dx) || !isHmm(dy)) throw new CommandError('bad-value', 'Offset must be integer');
    const wire = doc.wires.find((w) => w.id === wireId);
    if (!wire) throw new CommandError('not-found', `Wire ${wireId} not found`);
    const pts = wirePoints(doc, wire);
    const p = pts[index];
    const q = pts[index + 1];
    if (!p || !q) throw new CommandError('bad-value', `Wire ${wireId} has no segment ${index}`);
    // A slanted segment has no axis to move across (ADR-024).
    if (isSlanted(p, q))
      throw new CommandError('bad-value', `Segment ${index} of wire ${wireId} is slanted`);
    // Across the axis only: a vertical segment moves in x, a horizontal one in y.
    const off = p.x === q.x ? { x: dx, y: 0 } : { x: 0, y: dy };
    if (off.x === 0 && off.y === 0) return doc;
    const shift = (r: Point): Point => ({ x: r.x + off.x, y: r.y + off.y });

    const last = pts.length - 1;
    const path: Point[] = [];
    pts.forEach((r, i) => {
      const end: WireEnd | null = i === 0 ? wire.a : i === last ? wire.b : null;
      if (i !== index && i !== index + 1) {
        path.push(r);
        return;
      }
      // A corner or a free end moves; an attached end stays and the jog goes next to it.
      if (!end || end.kind === 'free') path.push(shift(r));
      else if (i === 0) path.push(r, shift(r));
      else path.push(shift(r), r);
    });
    const out = slideJunctions(withPath(doc, wireId, path), new Set([wireId]));
    if (overlapsAtNode(out, wireId))
      throw new CommandError('degenerate-wire', `Wire ${wireId} would run on top of a bus`);
    return out;
  };
}

/**
 * The wire with a new path; its free ends go to the path's ends. Zero-length segments are dropped
 * and the path is normalised. A path that doubles back on itself or collapses to a point is
 * refused with `CommandError`.
 */
function withPath(doc: Doc, wireId: string, path: readonly Point[]): Doc {
  const kept = path.filter((r, i) => i === 0 || !samePoint(r, path[i - 1] ?? r));
  for (let i = 2; i < kept.length; i++) {
    const [a, b, c] = [kept[i - 2], kept[i - 1], kept[i]];
    if (!a || !b || !c) continue;
    const [u, v] = [dir(a, b), dir(b, c)];
    if (u.x === -v.x && u.y === -v.y)
      throw new CommandError('degenerate-wire', `Wire ${wireId} would double back on itself`);
  }
  const norm = normalizePath(kept);
  if (norm.length < 2 || isDegenerate(norm))
    throw new CommandError('degenerate-wire', `Wire ${wireId} would collapse to a point`);
  const first = norm[0];
  const end = norm[norm.length - 1];
  const free = (e: WireEnd, at: Point | undefined): WireEnd =>
    e.kind === 'free' && at ? { kind: 'free', at } : e;
  return {
    ...doc,
    wires: doc.wires.map((w) =>
      w.id === wireId
        ? { ...w, a: free(w.a, first), b: free(w.b, end), bends: norm.slice(1, -1) }
        : w,
    ),
  };
}

/**
 * Drag the free end `side` of a wire to `to` (SPEC §2.4, ADR-020). The end segment keeps its
 * orientation: back along it the wire gets shorter, forward longer. Off its axis, the corner
 * before the end slides along the previous segment; a wire without corners gets one, and its
 * segment at the other end keeps its direction. Nothing else moves. A move that makes the wire
 * double back, collapse to a point or run on top of another wire at a node is refused with
 * `CommandError`. The same position returns the same document.
 */
export function moveWireEnd(wireId: string, side: 'a' | 'b', to: Point): Command {
  return (doc) => {
    if (!isHmm(to.x) || !isHmm(to.y)) throw new CommandError('bad-value', 'Point must be integer');
    const wire = doc.wires.find((w) => w.id === wireId);
    if (!wire) throw new CommandError('not-found', `Wire ${wireId} not found`);
    const end = wire[side];
    if (end.kind !== 'free')
      throw new CommandError('bad-value', `Wire ${wireId} end ${side} is not free`);
    if (samePoint(end.at, to)) return doc;
    // Work from the dragged end: pts[0] is that end.
    const pts = wirePoints(doc, wire);
    if (side === 'b') pts.reverse();
    const [old, next, ...rest] = pts;
    if (!old || !next) return doc;
    const horizontal = old.y === next.y;
    let path: Point[];
    // A slanted end segment (ADR-024) only follows the end.
    if (isSlanted(old, next)) path = [to, next, ...rest];
    else if (rest.length > 0)
      path = [to, horizontal ? { x: next.x, y: to.y } : { x: to.x, y: next.y }, ...rest];
    else if (horizontal ? to.y === next.y : to.x === next.x) path = [to, next];
    else path = [to, horizontal ? { x: to.x, y: next.y } : { x: next.x, y: to.y }, next];
    // The segment at an attached end keeps its direction: it does not turn through the part
    // or across the lead.
    const other = wire[side === 'a' ? 'b' : 'a'];
    const anchor = pts[pts.length - 1];
    const was = pts[pts.length - 2];
    const leg = path.filter((r) => anchor && !samePoint(r, anchor)).pop();
    if (other.kind !== 'free' && anchor && was && leg && !isSlanted(anchor, was)) {
      const [u, v] = [dir(anchor, was), dir(anchor, leg)];
      if (u.x !== v.x || u.y !== v.y)
        throw new CommandError('degenerate-wire', `Wire ${wireId} would turn at its attached end`);
    }
    if (side === 'b') path.reverse();
    const out = withPath(doc, wireId, path);
    if (overlapsAtNode(out, wireId))
      throw new CommandError('degenerate-wire', `Wire ${wireId} would run on top of a bus`);
    return out;
  };
}

/**
 * Connect the free end `side` of a wire to what it was released on (ADR-020): a pin, a node, the
 * free end of another wire or a point of another wire (a T-branch with a node). The wire keeps
 * its id and path. A target that is the wire itself, or an end that would run on top of another
 * wire at the new node, is refused with `CommandError`.
 */
export function attachWireEnd(
  wireId: string,
  side: 'a' | 'b',
  target: WireTarget,
  newId: () => string,
): Command {
  return (doc) => {
    const wire = doc.wires.find((w) => w.id === wireId);
    if (!wire) throw new CommandError('not-found', `Wire ${wireId} not found`);
    if (wire[side].kind !== 'free')
      throw new CommandError('bad-value', `Wire ${wireId} end ${side} is not free`);
    if (target.kind === 'wire' && target.wire === wireId)
      throw new CommandError('bad-wire', `Wire ${wireId} cannot end on itself`);
    if (target.kind === 'free') return doc;
    const rest = { ...doc, wires: doc.wires.filter((w) => w.id !== wireId) };
    const out = connectWire({ ...wire, [side]: target }, newId)(rest);
    // The wire may have been merged into another one through a free end: check them all.
    for (const w of out.wires)
      if (overlapsAtNode(out, w.id))
        throw new CommandError('degenerate-wire', `Wire ${wireId} would run on top of a wire`);
    return out;
  };
}

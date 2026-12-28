import type { Point } from '../units/index.ts';
import { netFinder, wireKey } from './connectivity.ts';
import type { Doc, Wire, WireEnd } from './document.ts';
import { samePoint, segments, wirePoints } from './geometry.ts';
import { normalizeTopology, onPath, passesThrough, splitWireAt } from './topology.ts';

/**
 * Wires of one net laid over each other merge (ADR-029; owner, 2026-11-26). A stretch two wires
 * of the same net share is drawn once: both wires are joined at its ends, the second copy goes.
 * Wires of different nets are left alone — merging them would connect the nets.
 */

interface Overlap {
  readonly w: string;
  readonly v: string;
  readonly p: Point;
  readonly q: Point;
}

const cross = (a: Point, b: Point, c: Point): number =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** The stretch two segments share on one line, when it has a length. */
export function sharedStretch(
  [a, b]: readonly [Point, Point],
  [c, d]: readonly [Point, Point],
): [Point, Point] | null {
  if (cross(a, b, c) !== 0 || cross(a, b, d) !== 0) return null;
  // Position along the line: the coordinate that changes along a–b.
  const t = a.x !== b.x ? (p: Point) => p.x : (p: Point) => p.y;
  const [s0, s1] = t(a) <= t(b) ? [a, b] : [b, a];
  const [r0, r1] = t(c) <= t(d) ? [c, d] : [d, c];
  const lo = t(s0) >= t(r0) ? s0 : r0;
  const hi = t(s1) <= t(r1) ? s1 : r1;
  return t(hi) > t(lo) ? [lo, hi] : null;
}

function findOverlap(doc: Doc, skip: ReadonlySet<string>): Overlap | null {
  const net = netFinder(doc);
  const paths = doc.wires.map((w) => ({
    id: w.id,
    net: net(wireKey(w.id)),
    segs: segments(wirePoints(doc, w)),
  }));
  for (let i = 0; i < paths.length; i++) {
    const w = paths[i];
    if (!w) continue;
    for (const v of paths.slice(i + 1)) {
      if (v.net !== w.net || skip.has(`${w.id}/${v.id}`)) continue;
      for (const s of w.segs) {
        for (const t of v.segs) {
          const hit = sharedStretch(s, t);
          if (hit) return { w: w.id, v: v.id, p: hit[0], q: hit[1] };
        }
      }
    }
  }
  return null;
}

const sameEnd = (e: WireEnd, f: WireEnd): boolean =>
  (e.kind === 'pin' && f.kind === 'pin' && e.part === f.part && e.pin === f.pin) ||
  (e.kind === 'node' && f.kind === 'node' && e.node === f.node);

/**
 * Join the family's wires at a point they all touch: an end there already on a pin or a node is
 * the hub, otherwise a new node; free ends attach to it, wires passing through are split.
 * Null when two different pins or nodes already sit at the point.
 */
function joinFamily(
  doc: Doc,
  family: Set<string>,
  at: Point,
  newId: () => string,
): { doc: Doc; hub: WireEnd } | null {
  const touching = doc.wires.filter((w) => family.has(w.id) && onPath(wirePoints(doc, w), at));
  const endsHere: WireEnd[] = [];
  for (const w of touching) {
    const pts = wirePoints(doc, w);
    if (samePoint(pts[0] ?? at, at) && w.a.kind !== 'free') endsHere.push(w.a);
    if (samePoint(pts[pts.length - 1] ?? at, at) && w.b.kind !== 'free') endsHere.push(w.b);
  }
  const [first] = endsHere;
  if (first && endsHere.some((e) => !sameEnd(e, first))) return null;
  const hub: WireEnd = first ?? { kind: 'node', node: newId() };
  if (!first && hub.kind === 'node') doc = { ...doc, nodes: [...doc.nodes, { id: hub.node, at }] };
  for (const w of touching) {
    const pts = wirePoints(doc, w);
    if (passesThrough(pts, at)) {
      const id = newId();
      doc = splitWireAt(doc, w.id, at, hub, id);
      family.add(id);
      continue;
    }
    const attach = (e: WireEnd, end: Point | undefined): WireEnd =>
      e.kind === 'free' && end && samePoint(end, at) ? hub : e;
    doc = {
      ...doc,
      wires: doc.wires.map((x) =>
        x.id === w.id ? { ...x, a: attach(x.a, pts[0]), b: attach(x.b, pts[pts.length - 1]) } : x,
      ),
    };
  }
  return { doc, hub };
}

/** Straight wire from hub to hub between p and q, in either direction. */
function isPiece(doc: Doc, w: Wire, p: Point, q: Point, hp: WireEnd, hq: WireEnd): boolean {
  const pts = wirePoints(doc, w);
  const [s, e] = [pts[0], pts[pts.length - 1]];
  if (pts.length !== 2 || !s || !e) return false;
  if (samePoint(s, p) && samePoint(e, q)) return sameEnd(w.a, hp) && sameEnd(w.b, hq);
  if (samePoint(s, q) && samePoint(e, p)) return sameEnd(w.a, hq) && sameEnd(w.b, hp);
  return false;
}

function resolve(doc: Doc, o: Overlap, newId: () => string): Doc | null {
  const family = new Set([o.w, o.v]);
  const atP = joinFamily(doc, family, o.p, newId);
  if (!atP) return null;
  const atQ = joinFamily(atP.doc, family, o.q, newId);
  if (!atQ) return null;
  const next = atQ.doc;
  const pieces = next.wires.filter(
    (w) => family.has(w.id) && isPiece(next, w, o.p, o.q, atP.hub, atQ.hub),
  );
  if (pieces.length < 2) return null;
  const extra = new Set(pieces.slice(1).map((w) => w.id));
  return normalizeTopology({ ...next, wires: next.wires.filter((w) => !extra.has(w.id)) });
}

/** Merge every stretch where wires of one net lie over each other; the same document when none. */
export function mergeOverlaps(doc: Doc, newId: () => string): Doc {
  const skip = new Set<string>();
  // Each step removes a wire or skips a pair; the bound only guards against a defect looping.
  for (let i = 0; i < 1000; i++) {
    const o = findOverlap(doc, skip);
    if (!o) return doc;
    const next = resolve(doc, o, newId);
    if (next) doc = next;
    else skip.add(`${o.w}/${o.v}`);
  }
  return doc;
}

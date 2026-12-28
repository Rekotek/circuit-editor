import type { Point } from '../units/index.ts';
import type { Doc } from './document.ts';
import { isSlanted, normalizePath, samePoint, wirePoints } from './geometry.ts';
import { isDegenerate } from './reroute.ts';
import { nodeEnds, passesThrough, pointsFrom, type Side } from './topology.ts';

/** Unit direction of the segment p → q (both points differ on exactly one axis). */
const dir = (p: Point, q: Point): Point => ({
  x: Math.sign(q.x - p.x),
  y: Math.sign(q.y - p.y),
});

/** Bends of a wire given its new path ordered from the end on `side`. */
function bendsFrom(side: Side, path: readonly Point[]): Point[] {
  const ordered = normalizePath(path);
  return (side === 'a' ? ordered : [...ordered].reverse()).slice(1, -1);
}

/**
 * Try to slide node `nodeId` after `wireId` was re-routed (SPEC §2.4, step 5). The wire now
 * reaches the node along the rail, on top of another wire: its last segment runs from its corner
 * C into the node, and one other wire leaves the node in the same direction. If every other wire
 * at the node leaves it along that axis (a T-branch on a straight rail) and C lies inside the
 * overlapped wire's first segment, the node moves to C: the re-routed wire loses its last segment,
 * the rail on one side gets shorter and on the other longer. When C lies on or past the end of
 * that segment (the rail turns there), the node moves to the turn instead, so the wire no longer
 * runs over the rail (owner, 2026-11-24). Otherwise the document is returned unchanged.
 */
function slideOne(doc: Doc, nodeId: string, wireId: string): Doc {
  const node = doc.nodes.find((n) => n.id === nodeId);
  const ends = nodeEnds(doc).get(nodeId) ?? [];
  const own = ends.find((e) => e.wire.id === wireId);
  // A wire closed on the node is left alone.
  if (!node || !own || ends.filter((e) => e.wire.id === wireId).length > 1) return doc;
  const mine = pointsFrom(doc, own.wire, own.side);
  // A wire with no corner would collapse.
  const corner = mine.length >= 3 ? mine[1] : undefined;
  if (!corner) return doc;
  const d = dir(node.at, corner);
  const others = ends
    .filter((e) => e !== own)
    .map((e) => ({ ...e, path: pointsFrom(doc, e.wire, e.side) }));
  // A slanted branch (ADR-024) runs neither along the rail nor across it: the node stays.
  const slantedAt = (path: readonly Point[]): boolean => {
    const [p, q] = path;
    return !!p && !!q && isSlanted(p, q);
  };
  if (slantedAt(mine) || others.some((o) => slantedAt(o.path))) return doc;
  let target: Point | undefined;
  for (const { path } of others) {
    const next = path[1];
    if (!next) return doc;
    const od = dir(node.at, next);
    if (od.x * d.y !== od.y * d.x) return doc; // leaves the node across the axis: not a rail
    if (od.x !== d.x || od.y !== d.y) continue; // the opposite side of the rail
    if (target) return doc; // two wires run on top of each other already
    if (passesThrough([node.at, next], corner)) {
      target = corner;
      continue;
    }
    // The corner is on or past the rail's turn: the node stops in the turn (owner, 2026-11-24),
    // unless the wire would go on along the rail's next segment and run over it again.
    const after = path[2];
    const ownAfter = samePoint(corner, next) ? mine[2] : corner;
    if (after && ownAfter) {
      const rd = dir(next, after);
      const wd = dir(next, ownAfter);
      if (rd.x === wd.x && rd.y === wd.y) return doc;
    }
    target = next;
  }
  if (!target) return doc;
  const to = target;

  const bends = new Map([
    [own.wire.id, bendsFrom(own.side, [to, ...mine.slice(1)])],
    ...others.map((o) => [o.wire.id, bendsFrom(o.side, [to, ...o.path.slice(1)])] as const),
  ]);
  const out: Doc = {
    ...doc,
    nodes: doc.nodes.map((n) => (n.id === nodeId ? { ...n, at: to } : n)),
    wires: doc.wires.map((w) => {
      const b = bends.get(w.id);
      return b ? { ...w, bends: b } : w;
    }),
  };
  const touched = out.wires.filter((w) => bends.has(w.id));
  return touched.some((w) => isDegenerate(wirePoints(out, w))) ? doc : out;
}

/**
 * After a move re-routed `wireIds`, slide the T-junctions those wires reach along their rails
 * (SPEC §2.4, step 5). Nodes in `fixed` (moved with the selection) are not touched.
 */
export function slideJunctions(
  doc: Doc,
  wireIds: ReadonlySet<string>,
  fixed: ReadonlySet<string> = new Set(),
): Doc {
  // A slide keeps every node's degree: a node of degree 2 or less is never looked at.
  const degree = new Map([...nodeEnds(doc)].map(([id, ends]) => [id, ends.length]));
  let out = doc;
  for (const w of doc.wires) {
    if (!wireIds.has(w.id)) continue;
    for (const end of [w.a, w.b]) {
      if (end.kind !== 'node' || fixed.has(end.node) || (degree.get(end.node) ?? 0) < 3) continue;
      out = slideOne(out, end.node, w.id);
    }
  }
  return out;
}

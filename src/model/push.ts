import type { Point } from '../units/index.ts';
import type { Doc, Wire, WireEnd } from './document.ts';
import { isSlanted, normalizePath, samePoint, wirePoints } from './geometry.ts';
import { nodeEnds, pointsFrom, type Side } from './topology.ts';

/** Unit direction of an orthogonal segment p → q; null for a slanted or zero segment. */
function dirOf(p: Point, q: Point): Point | null {
  if (samePoint(p, q) || isSlanted(p, q)) return null;
  return { x: Math.sign(q.x - p.x), y: Math.sign(q.y - p.y) };
}

const same = (a: Point | null, b: Point | null): boolean =>
  !!a && !!b && a.x === b.x && a.y === b.y;
const neg = (a: Point): Point => ({ x: -a.x, y: -a.y });

/** A node pushed by a part moving towards it: `by` — its offset, `dir` — the push direction. */
export interface Push {
  readonly by: Point;
  readonly dir: Point;
}

const other = (side: Side): Side => (side === 'a' ? 'b' : 'a');

/**
 * Nodes pushed by moving pins (ADR-028). A node joined by a straight orthogonal wire to a pin
 * that moves towards it and reaches or passes it goes along that wire by the pin's travel, so the
 * wire keeps its length.
 * The node stays when it is a T on a cross rail (orthogonal wires leave it on both sides across
 * the push), when another wire already leaves it towards the pin, when it is in `fixed`, or when
 * two pins push it differently. `pinTo` gives the new place of a pin end (null — it stays).
 */
export function pushedNodes(
  doc: Doc,
  pinTo: (end: WireEnd, wire: Wire) => Point | null,
  fixed: ReadonlySet<string> = new Set(),
): Map<string, Push> {
  const ends = nodeEnds(doc);
  const found = new Map<string, Push | null>();
  for (const wire of doc.wires) {
    const pts = wirePoints(doc, wire);
    const [p0, p1] = pts;
    if (pts.length !== 2 || !p0 || !p1) continue;
    for (const side of ['a', 'b'] as const) {
      const pinEnd = wire[side];
      const nodeEnd = wire[other(side)];
      if (pinEnd.kind !== 'pin' || nodeEnd.kind !== 'node' || fixed.has(nodeEnd.node)) continue;
      const to = pinTo(pinEnd, wire);
      if (!to) continue;
      const [from, at] = side === 'a' ? [p0, p1] : [p1, p0];
      const u = dirOf(from, at);
      if (!u) continue;
      const t = (to.x - from.x) * u.x + (to.y - from.y) * u.y;
      const gap = Math.abs(at.x - from.x) + Math.abs(at.y - from.y);
      // Only a pin that reaches the node or passes it pushes (owner, 2026-11-25): a pin that
      // stops short leaves the node, its wire gets shorter and the other wires stay straight.
      if (t < gap) continue;
      const push: Push = { by: { x: u.x * t, y: u.y * t }, dir: u };
      if (!canPush(doc, ends.get(nodeEnd.node) ?? [], wire, u)) continue;
      const prev = found.get(nodeEnd.node);
      if (prev === undefined) found.set(nodeEnd.node, push);
      else if (prev && !same(prev.by, push.by)) found.set(nodeEnd.node, null);
    }
  }
  const out = new Map<string, Push>();
  for (const [id, push] of found) if (push) out.set(id, push);
  return out;
}

function canPush(
  doc: Doc,
  ends: readonly { wire: Wire; side: Side }[],
  pusher: Wire,
  u: Point,
): boolean {
  let across = 0;
  for (const e of ends) {
    if (e.wire.id === pusher.id) continue;
    const [n, q] = pointsFrom(doc, e.wire, e.side);
    const d = n && q ? dirOf(n, q) : null;
    if (!d) continue;
    if (same(d, neg(u))) return false; // a wire already runs towards the pin
    if (d.x * u.x + d.y * u.y === 0) across |= d.x + d.y > 0 ? 1 : 2;
  }
  return across !== 3;
}

/**
 * Pushed nodes the move broke: a wire at the node collapsed, a wire that ran on in the push
 * direction no longer does (the node passed its next corner), or a wire now runs back towards
 * the pushing pin, on top of the pushing wire.
 */
export function brokenPushes(before: Doc, after: Doc, pushes: ReadonlyMap<string, Push>): string[] {
  const was = nodeEnds(before);
  const now = nodeEnds(after);
  const bad: string[] = [];
  for (const [id, push] of pushes) {
    const old = new Map((was.get(id) ?? []).map((e) => [`${e.wire.id}:${e.side}`, e] as const));
    const broken = (now.get(id) ?? []).some((e) => {
      const path = pointsFrom(after, e.wire, e.side);
      const [n, q] = path;
      if (!n || !q || (path.length === 2 && samePoint(n, q))) return true;
      const d = dirOf(n, q);
      const o = old.get(`${e.wire.id}:${e.side}`);
      const [n0, q0] = o ? pointsFrom(before, o.wire, o.side) : [];
      const d0 = n0 && q0 ? dirOf(n0, q0) : null;
      if (same(d0, push.dir)) return !same(d, push.dir);
      return same(d, neg(push.dir)) && !same(d0, neg(push.dir));
    });
    if (broken) bad.push(id);
  }
  return bad;
}

/** An id not used by any node or wire, made from `base` (the same input gives the same id). */
function freshId(doc: Doc, base: string): string {
  const used = new Set([...doc.nodes.map((n) => n.id), ...doc.wires.map((w) => w.id)]);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`;
}

const onPin = (e: WireEnd, key: string): boolean =>
  e.kind === 'pin' && `${e.part}:${e.pin}` === key;

/**
 * Two or more wires that leave one of `pins` (keys `part:pin`) in the same direction run over
 * each other (ADR-028). A node goes where the shortest of their first segments ends; those wires
 * start from the node, and one new wire joins the pin to it. The connections stay the same.
 */
export function splitDoubledPins(doc: Doc, pins: ReadonlySet<string>): Doc {
  let out = doc;
  for (const key of pins) {
    for (;;) {
      const next = splitOnce(out, key);
      if (next === out) break;
      out = next;
    }
  }
  return out;
}

function splitOnce(doc: Doc, key: string): Doc {
  const ends = doc.wires.flatMap((wire) =>
    (['a', 'b'] as const)
      .filter((side) => onPin(wire[side], key))
      .map((side) => ({ wire, side, path: pointsFrom(doc, wire, side) })),
  );
  for (const e of ends) {
    const [p, q] = e.path;
    const d = p && q ? dirOf(p, q) : null;
    if (!p || !d) continue;
    const group = ends.filter((f) => {
      const [fp, fq] = f.path;
      return fp && fq && same(dirOf(fp, fq), d) && !(f.wire.id === e.wire.id && f.side !== e.side);
    });
    if (group.length < 2) continue;
    const reach = (f: (typeof group)[number]) => {
      const fq = f.path[1];
      return fq ? Math.abs(fq.x - p.x) + Math.abs(fq.y - p.y) : 0;
    };
    const nearest = group.reduce((m, f) => (reach(f) < reach(m) ? f : m));
    const at = nearest.path[1];
    if (!at) continue;
    // A wire that ends right there would collapse: its far end is the junction already.
    if (group.some((f) => f.path.length === 2 && samePoint(f.path[1] ?? p, at))) continue;
    const nodeId = freshId(doc, `${nearest.wire.id}-j`);
    const node: WireEnd = { kind: 'node', node: nodeId };
    const rest = new Map(
      group.map((f) => {
        const pts = normalizePath([at, ...f.path.slice(1)]);
        const ordered = f.side === 'a' ? pts : [...pts].reverse();
        return [f.wire.id, { side: f.side, bends: ordered.slice(1, -1) }] as const;
      }),
    );
    const withNode: Doc = { ...doc, nodes: [...doc.nodes, { id: nodeId, at }] };
    const stem: Wire = {
      id: freshId(withNode, `${nearest.wire.id}-p`),
      a: e.wire[e.side],
      b: node,
      bends: [],
    };
    return {
      ...withNode,
      wires: [
        ...doc.wires.map((w) => {
          const r = rest.get(w.id);
          return r ? { ...w, [r.side]: node, bends: r.bends } : w;
        }),
        stem,
      ],
    };
  }
  return doc;
}

import type { Doc, Wire, WireEnd } from '../model/document.ts';
import {
  endPosition,
  hasNoZeroSegment,
  isPinJoint,
  normalizePath,
  sameEnd,
  samePoint,
  wirePoints,
} from '../model/geometry.ts';
import { isDegenerate } from '../model/reroute.ts';
import {
  joinAt,
  normalizeTopology,
  passesThrough,
  pointsFrom,
  splitWireAt,
  TopologyError,
} from '../model/topology.ts';
import type { Point } from '../units/index.ts';
import { CommandError, type Command } from './commands.ts';

/** Where a wire end is dropped: a pin, a node, empty space, or a point of another wire. */
export type WireTarget =
  WireEnd | { readonly kind: 'wire'; readonly wire: string; readonly at: Point };

export interface NewWire {
  readonly id: string;
  readonly a: WireTarget;
  readonly b: WireTarget;
  readonly bends: readonly Point[];
}

/** Pieces a wire was split into during one command, by the original wire id. */
type Pieces = Map<string, string[]>;

/**
 * Turn a drop target into a wire end. A point inside the target wire splits it and makes a
 * node (T-branch, SPEC §2.4); the wire's own end is reused (a free end is joined through a
 * node, which the final normalisation merges away). Only the target wire and the pieces it was
 * split into earlier in the same command are looked at: another wire that merely passes the
 * point is not connected (ADR-003).
 */
function resolve(
  doc: Doc,
  target: WireTarget,
  newId: () => string,
  pieces: Pieces,
): { doc: Doc; end: WireEnd } {
  if (target.kind !== 'wire') return { doc, end: target };
  const at = target.at;
  const family = pieces.get(target.wire) ?? [target.wire];
  const candidates = doc.wires.filter((w) => family.includes(w.id));
  if (candidates.length === 0)
    throw new CommandError('bad-wire', 'Wire end refers to a missing wire');
  const nodeId = newId();
  const node: WireEnd = { kind: 'node', node: nodeId };
  const hit = candidates.find((w) => passesThrough(wirePoints(doc, w), at));
  if (hit) {
    const half = newId();
    pieces.set(target.wire, [...family, half]);
    const withNode = { ...doc, nodes: [...doc.nodes, { id: nodeId, at }] };
    return { doc: splitWireAt(withNode, hit.id, at, node, half), end: node };
  }
  for (const wire of candidates) {
    for (const side of ['a', 'b'] as const) {
      const e = wire[side];
      if (!samePoint(endPosition(doc, e), at)) continue;
      if (e.kind !== 'free') return { doc, end: e };
      return {
        doc: {
          ...doc,
          nodes: [...doc.nodes, { id: nodeId, at }],
          wires: doc.wires.map((w) => (w.id === wire.id ? { ...w, [side]: node } : w)),
        },
        end: node,
      };
    }
  }
  throw new CommandError('bad-wire', 'The point is not on the wire');
}

/**
 * Add a finished wire whose ends may land on other wires. One command = one history step:
 * splits, the node and the new wire appear together.
 */
export function connectWire(wire: NewWire, newId: () => string): Command {
  return (doc) => {
    if (doc.wires.some((w) => w.id === wire.id))
      throw new CommandError('bad-wire', 'Duplicate wire id');
    try {
      const pieces: Pieces = new Map();
      const ra = resolve(doc, wire.a, newId, pieces);
      const rb = resolve(ra.doc, wire.b, newId, pieces);
      const next = rb.doc;
      const added: Wire = { id: wire.id, a: ra.end, b: rb.end, bends: [...wire.bends] };
      // A wire from a pin or a node back to itself connects nothing (as at stage 1).
      if (ra.end.kind !== 'free' && sameEnd(ra.end, rb.end))
        throw new CommandError('bad-wire', 'Wire starts and ends on the same point');
      const pts = normalizePath(wirePoints(next, added));
      if (isDegenerate(pts) || !hasNoZeroSegment(pts)) {
        throw new CommandError('bad-wire', 'Wire has a zero-length segment');
      }
      return normalizeTopology({
        ...next,
        wires: [...next.wires, { ...added, bends: pts.slice(1, -1) }],
      });
    } catch (e) {
      if (e instanceof CommandError) throw e;
      if (e instanceof TopologyError) throw new CommandError('bad-wire', e.message);
      throw new CommandError('bad-wire', 'Wire end refers to a missing object');
    }
  };
}

/** Delete a wire; nodes it leaves with fewer than three wires are merged away or removed. */
export function deleteWire(id: string): Command {
  return (doc) => {
    if (!doc.wires.some((w) => w.id === id))
      throw new CommandError('not-found', `Wire ${id} not found`);
    return normalizeTopology({ ...doc, wires: doc.wires.filter((w) => w.id !== id) });
  };
}

/** The "Узел" tool: connect everything that meets at the point (SPEC §2.4). */
export function placeJunction(at: Point, newId: () => string): Command {
  return (doc) => {
    try {
      return joinAt(doc, at, newId);
    } catch (e) {
      if (e instanceof TopologyError) throw new CommandError('nothing-to-join', e.message);
      throw e;
    }
  };
}

/** A junction dot: a node, or a pin with two or more wires (its lead makes the third branch). */
export type Junction =
  | { readonly kind: 'node'; readonly node: string }
  | { readonly kind: 'pin'; readonly part: string; readonly pin: string };

/**
 * Delete a junction (owner, 2026-11-24; on a pin, 2026-12-19). The wires stay where they are;
 * the connection goes. Two wires that leave the junction in opposite directions become one wire
 * again (a crossing without connection, or a whole bus at a T-branch); every other wire gets a
 * free end there. On a pin the part stays: pin-to-pin joints on it (ADR-022) are removed, and a
 * wire passing over it is left as a touch without connection.
 */
export function removeJunction(target: Junction, newId: () => string): Command {
  return (doc) => {
    const isTarget = (e: WireEnd): boolean =>
      target.kind === 'node'
        ? e.kind === 'node' && e.node === target.node
        : e.kind === 'pin' && e.part === target.part && e.pin === target.pin;
    let at: Point;
    let nodes = doc.nodes;
    let wires = doc.wires;
    if (target.kind === 'node') {
      const node = doc.nodes.find((n) => n.id === target.node);
      if (!node) throw new CommandError('not-found', `Node ${target.node} not found`);
      at = node.at;
      nodes = doc.nodes.filter((n) => n.id !== target.node);
    } else {
      const ends = doc.wires.flatMap((w) => [w.a, w.b]).filter(isTarget);
      const first = ends[0];
      if (!first || ends.length < 2)
        throw new CommandError('not-found', `No junction on pin ${target.part}:${target.pin}`);
      at = endPosition(doc, first);
      wires = doc.wires.filter((w) => !(isPinJoint(doc, w) && (isTarget(w.a) || isTarget(w.b))));
    }
    const ends = wires.flatMap((wire) =>
      (['a', 'b'] as const).filter((side) => isTarget(wire[side])).map((side) => ({ wire, side })),
    );
    // The direction of the first segment from the junction, as a unit step.
    const dir = (e: (typeof ends)[number]): Point => {
      const [p, q] = pointsFrom(doc, e.wire, e.side);
      if (!p || !q) return { x: 0, y: 0 };
      return { x: Math.sign(q.x - p.x), y: Math.sign(q.y - p.y) };
    };
    const newEnd = new Map<string, WireEnd>(); // "wireId/side" → end
    const added = [...nodes];
    const used = new Set<number>();
    ends.forEach((e, i) => {
      if (used.has(i)) return;
      const d = dir(e);
      const j = ends.findIndex(
        (f, k) =>
          k > i &&
          !used.has(k) &&
          f.wire.id !== e.wire.id &&
          dir(f).x === -d.x &&
          dir(f).y === -d.y,
      );
      const f = ends[j];
      if (!f) return;
      used.add(i).add(j);
      // A node of degree 2: the final normalisation merges the pair into one wire.
      const id = newId();
      added.push({ id, at });
      newEnd.set(`${e.wire.id}/${e.side}`, { kind: 'node', node: id });
      newEnd.set(`${f.wire.id}/${f.side}`, { kind: 'node', node: id });
    });
    const freeEnd: WireEnd = { kind: 'free', at };
    const end = (w: Wire, side: 'a' | 'b'): WireEnd =>
      isTarget(w[side]) ? (newEnd.get(`${w.id}/${side}`) ?? freeEnd) : w[side];
    return normalizeTopology({
      ...doc,
      nodes: added,
      wires: wires.map((w) => ({ ...w, a: end(w, 'a'), b: end(w, 'b') })),
    });
  };
}

import type { Point } from '../units/index.ts';
import type { Doc, Wire, WireEnd } from './document.ts';
import {
  isPinJoint,
  normalizePath,
  pinPosition,
  samePoint,
  segments,
  symbolOf,
  wirePoints,
} from './geometry.ts';
import { isDegenerate } from './reroute.ts';

/**
 * Wire topology (ADR-003): splitting a wire, joining conductors at a point, and the one
 * normalisation every topology change ends with — a node exists only with three or more wires.
 */

export type Side = 'a' | 'b';

export class TopologyError extends Error {}

const other = (s: Side): Side => (s === 'a' ? 'b' : 'a');

const within = (v: number, a: number, b: number): boolean =>
  v >= Math.min(a, b) && v <= Math.max(a, b);

/** Is p on segment a–b? Exact in integers, for a slanted segment too (ADR-024). */
function onSegment(p: Point, a: Point, b: Point): boolean {
  if (!within(p.x, a.x, b.x) || !within(p.y, a.y, b.y)) return false;
  return (b.x - a.x) * (p.y - a.y) === (b.y - a.y) * (p.x - a.x);
}

/** Is p on the wire's path (ends and corners included)? */
export function onPath(points: readonly Point[], p: Point): boolean {
  return segments(points).some(([a, b]) => onSegment(p, a, b));
}

/** Does the path pass through p — on it, but at neither end? */
export function passesThrough(points: readonly Point[], p: Point): boolean {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || samePoint(p, first) || samePoint(p, last)) return false;
  return onPath(points, p);
}

/**
 * Point of the path nearest to p (for a click on a wire). On a slanted segment (ADR-024) only
 * integer points that lie exactly on it count: p itself when it does, else the nearer end.
 */
export function nearestOnPath(points: readonly Point[], p: Point): Point {
  let best: Point = points[0] ?? p;
  let bestD = Infinity;
  for (const [a, b] of segments(points)) {
    const slanted = a.x !== b.x && a.y !== b.y;
    const q = !slanted
      ? {
          x: Math.min(Math.max(p.x, Math.min(a.x, b.x)), Math.max(a.x, b.x)),
          y: Math.min(Math.max(p.y, Math.min(a.y, b.y)), Math.max(a.y, b.y)),
        }
      : onSegment(p, a, b)
        ? p
        : Math.hypot(a.x - p.x, a.y - p.y) <= Math.hypot(b.x - p.x, b.y - p.y)
          ? a
          : b;
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/** The wire's points ordered so that the end on `side` comes first. */
export function pointsFrom(doc: Doc, wire: Wire, side: Side): Point[] {
  const pts = wirePoints(doc, wire);
  return side === 'a' ? pts : pts.reverse();
}

/** Wire ends on every node, by node id (a node without wires has an empty list). */
export function nodeEnds(doc: Doc): Map<string, { wire: Wire; side: Side }[]> {
  const ends = new Map<string, { wire: Wire; side: Side }[]>();
  for (const n of doc.nodes) ends.set(n.id, []);
  for (const wire of doc.wires) {
    for (const side of ['a', 'b'] as const) {
      const e = wire[side];
      if (e.kind === 'node') ends.get(e.node)?.push({ wire, side });
    }
  }
  return ends;
}

const setEnd = (w: Wire, side: Side, end: WireEnd): Wire => ({ ...w, [side]: end });

/** One normalisation step; returns the same document when there is nothing to do. */
function step(doc: Doc): Doc {
  const ends = nodeEnds(doc);
  for (const node of doc.nodes) {
    const list = ends.get(node.id) ?? [];
    if (list.length >= 3) continue;
    const nodes = doc.nodes.filter((n) => n.id !== node.id);
    const free: WireEnd = { kind: 'free', at: node.at };
    const [e1, e2] = list;
    if (!e1) return { ...doc, nodes };
    if (!e2 || e1.wire.id === e2.wire.id) {
      // Degree 1, or a wire closed on itself through this node: its ends become free.
      const wires = doc.wires.map((w) => {
        if (w.id !== e1.wire.id) return w;
        let next = setEnd(w, e1.side, free);
        if (e2) next = setEnd(next, e2.side, free);
        return next;
      });
      return { ...doc, nodes, wires };
    }
    // Degree 2: the two wires become one, keeping the first wire's id and place in the list.
    const head = pointsFrom(doc, e1.wire, e1.side).reverse();
    const tail = pointsFrom(doc, e2.wire, e2.side);
    const pts = normalizePath([...head, ...tail.slice(1)]);
    const merged: Wire = {
      id: e1.wire.id,
      a: e1.wire[other(e1.side)],
      b: e2.wire[other(e2.side)],
      bends: pts.slice(1, -1),
    };
    const wires = doc.wires
      .filter((w) => w.id !== e2.wire.id)
      // Two wires laid over each other collapse to a point: nothing is left to draw.
      .flatMap((w) => (w.id === merged.id ? (isDegenerate(pts) ? [] : [merged]) : [w]));
    return { ...doc, nodes, wires };
  }
  return doc;
}

/**
 * Bring nodes to the invariant (SPEC §2.4): a node without wires disappears, a node with one
 * wire leaves a free end, a node with two wires merges them. Repeats until nothing changes.
 */
export function normalizeTopology(doc: Doc): Doc {
  for (;;) {
    const next = step(doc);
    if (next === doc) return doc;
    doc = next;
  }
}

/**
 * Split a wire at a point it passes through: the wire keeps its id and its end `a`, a new wire
 * takes end `b`; both get `end` (a node or a pin at that point) as their new end.
 */
export function splitWireAt(
  doc: Doc,
  wireId: string,
  at: Point,
  end: WireEnd,
  newWireId: string,
): Doc {
  const wire = doc.wires.find((w) => w.id === wireId);
  if (!wire) throw new TopologyError(`Wire ${wireId} missing`);
  const pts = wirePoints(doc, wire);
  if (!passesThrough(pts, at)) throw new TopologyError(`Wire ${wireId} does not pass the point`);
  const i = segments(pts).findIndex(([p, q]) => onSegment(at, p, q));
  const head = normalizePath([...pts.slice(0, i + 1), at]);
  const tail = normalizePath([at, ...pts.slice(i + 1)]);
  const first: Wire = { id: wire.id, a: wire.a, b: end, bends: head.slice(1, -1) };
  const second: Wire = { id: newWireId, a: end, b: wire.b, bends: tail.slice(1, -1) };
  return { ...doc, wires: doc.wires.flatMap((w) => (w.id === wireId ? [first, second] : [w])) };
}

export interface Conductors {
  readonly pins: readonly { part: string; pin: string }[];
  readonly nodes: readonly string[];
  /** Free wire ends lying on the point. */
  readonly freeEnds: readonly { wire: string; side: Side }[];
  /** Wires passing through the point (it is on the path, but at neither end). */
  readonly through: readonly string[];
}

/** Everything conductive at a point, by coordinates. */
export function conductorsAt(doc: Doc, at: Point): Conductors {
  const pins: { part: string; pin: string }[] = [];
  for (const part of doc.parts) {
    for (const pin of symbolOf(doc, part).pins) {
      if (samePoint(pinPosition(doc, part, pin.id), at)) pins.push({ part: part.id, pin: pin.id });
    }
  }
  const nodes = doc.nodes.filter((n) => samePoint(n.at, at)).map((n) => n.id);
  const freeEnds: { wire: string; side: Side }[] = [];
  const through: string[] = [];
  for (const w of doc.wires) {
    for (const side of ['a', 'b'] as const) {
      const e = w[side];
      if (e.kind === 'free' && samePoint(e.at, at)) freeEnds.push({ wire: w.id, side });
    }
    if (passesThrough(wirePoints(doc, w), at)) through.push(w.id);
  }
  return { pins, nodes, freeEnds, through };
}

/**
 * Join everything conductive at a point (the "Узел" tool): wires passing through are split,
 * free ends and other nodes are attached. The hub is the pin at that point when there is one,
 * otherwise a node. Other pins on the spot get a pin-to-pin joint to the hub pin (ADR-022),
 * unless a joint already holds them. Throws when fewer than two conductors are left to join.
 */
export function joinAt(doc: Doc, at: Point, newId: () => string): Doc {
  const c = conductorsAt(doc, at);
  const samePin = (e: WireEnd, p: { part: string; pin: string }): boolean =>
    e.kind === 'pin' && e.part === p.part && e.pin === p.pin;
  const jointed = (p: { part: string; pin: string }): boolean =>
    doc.wires.some((w) => isPinJoint(doc, w) && (samePin(w.a, p) || samePin(w.b, p)));
  const [pin, ...others] = c.pins;
  const loose = pin && !jointed(pin) ? others : others.filter((p) => !jointed(p));
  const count =
    (pin ? 1 : 0) + loose.length + c.nodes.length + c.freeEnds.length + c.through.length;
  if (count < 2) throw new TopologyError('Nothing to join at this point');
  let hub: WireEnd;
  let next = doc;
  if (pin) hub = { kind: 'pin', part: pin.part, pin: pin.pin };
  else {
    let id = c.nodes[0];
    if (id === undefined) {
      id = newId();
      next = { ...next, nodes: [...next.nodes, { id, at }] };
    }
    hub = { kind: 'node', node: id };
  }
  for (const wireId of c.through) next = splitWireAt(next, wireId, at, hub, newId());
  const absorbed = new Set(c.nodes.filter((n) => hub.kind !== 'node' || n !== hub.node));
  const isFree = (w: Wire, side: Side): boolean =>
    c.freeEnds.some((f) => f.wire === w.id && f.side === side);
  const reattach = (w: Wire, side: Side): WireEnd => {
    const e = w[side];
    if (isFree(w, side)) return hub;
    return e.kind === 'node' && absorbed.has(e.node) ? hub : e;
  };
  const joints: Wire[] = loose.map((p) => ({
    id: newId(),
    a: hub,
    b: { kind: 'pin', part: p.part, pin: p.pin },
    bends: [],
  }));
  next = {
    ...next,
    nodes: next.nodes.filter((n) => !absorbed.has(n.id)),
    wires: [
      ...next.wires
        .map((w) => ({ ...w, a: reattach(w, 'a'), b: reattach(w, 'b') }))
        // A wire whose both ends landed on the hub with no path left is gone.
        .filter((w) => isPinJoint(next, w) || !isDegenerate(normalizePath(wirePoints(next, w)))),
      ...joints,
    ],
  };
  return normalizeTopology(next);
}

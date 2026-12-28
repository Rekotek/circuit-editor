import {
  isDesignatorFree,
  nextDesignator,
  nextFree,
  packageChip,
  packageOf,
  packageValue,
  placeElement,
  splitDesignator,
} from '../model/designators.ts';
import {
  NO_LABEL_OFFSETS,
  type Doc,
  type PageSetup,
  type Part,
  type Wire,
  type WireEnd,
} from '../model/document.ts';
import {
  endPosition,
  findPart,
  hasNoZeroSegment,
  normalizePath,
  pinAxis,
  pinOutward,
  pinPosition,
  isPinJoint,
  sameEnd,
  samePoint,
  symbolOf,
  wirePoints,
} from '../model/geometry.ts';
import { brokenPushes, pushedNodes, splitDoubledPins, type Push } from '../model/push.ts';
import { isDegenerate, rerouteWire, type EndMove } from '../model/reroute.ts';
import { slideJunctions } from '../model/slide.ts';
import { normalizeTopology } from '../model/topology.ts';
import { fitShift } from '../model/part-fit.ts';
import { PART_SCALES, type PartScale } from '../model/part-size.ts';
import { GRID } from '../model/symbol.ts';
import type { SymbolDef } from '../model/symbol.ts';
import { isHmm, type Placement, type QuarterTurn } from '../units/index.ts';

/**
 * Commands (SPEC §6, "Редактор"): pure functions doc → new doc. Undo/redo is done by the
 * history keeping the document before and after each command, so undo restores it exactly.
 * Invalid input throws CommandError; the document is then left unchanged.
 */
export type Command = (doc: Doc) => Doc;

export type CommandErrorCode =
  | 'not-found'
  | 'designator-taken'
  | 'designator-empty'
  /** An element designator that is not DDn.k of an element of the same kind (ADR-018). */
  | 'designator-format'
  /** The other element lacks a pin that has a wire (the supply of the first element). */
  | 'designator-pins'
  | 'degenerate-wire'
  /** No room for the parts at a larger size (ADR-031): `detail` names them. */
  | 'parts-crowded'
  | 'bad-wire'
  | 'nothing-to-join'
  | 'title-empty'
  | 'bad-value';

export class CommandError extends Error {
  readonly code: CommandErrorCode;
  /** What the refusal is about, shown after the message (designators of the parts in the way). */
  readonly detail: string | undefined;
  constructor(code: CommandErrorCode, message: string, detail?: string) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

function requirePart(doc: Doc, id: string): Part {
  const p = doc.parts.find((q) => q.id === id);
  if (!p) throw new CommandError('not-found', `Part ${id} not found`);
  return p;
}

const replacePart = (doc: Doc, part: Part): Doc => ({
  ...doc,
  parts: doc.parts.map((p) => (p.id === part.id ? part : p)),
});

/**
 * Place a part; the symbol is snapshotted into the document (SPEC §5). An element of a chip
 * (ADR-018) goes to the first package with a free element of its kind: `kind` lists the elements
 * of that kind, and the one placed may be a sibling of `sym`.
 */
export function addPart(
  sym: SymbolDef,
  at: Placement,
  id: string,
  kind: readonly SymbolDef[] = [],
): Command {
  return (doc) => {
    const element = sym.unit ? placeElement(doc, kind.length > 0 ? kind : [sym]) : null;
    const placed = element?.sym ?? sym;
    const designator =
      element?.designator ?? (sym.prefix === null ? null : nextDesignator(doc, sym.prefix));
    const pkg = designator === null ? null : splitDesignator(designator).pkg;
    const part: Part = {
      id,
      symbol: placed.id,
      x: at.x,
      y: at.y,
      rotation: at.rotation,
      mirror: at.mirror,
      designator,
      value:
        (element && pkg !== null ? packageValue(doc, pkg) : undefined) ?? placed.defaultValue ?? '',
      labels: NO_LABEL_OFFSETS,
    };
    if (!isHmm(part.x) || !isHmm(part.y))
      throw new CommandError('bad-value', 'Position must be integer');
    return {
      ...withSnapshot(doc, placed),
      parts: [...doc.parts, part],
    };
  };
}

/**
 * Place elements of one chip together in a new package (ADR-041): `DAn.k`, `k` the element
 * number of each symbol, `n` the first free package number. One command, one step of history.
 */
export function addPackage(
  elements: readonly { readonly sym: SymbolDef; readonly at: Placement; readonly id: string }[],
): Command {
  return (doc) => {
    const units = elements.map((e) => e.sym.unit);
    const first = elements[0]?.sym;
    if (
      !first?.unit ||
      first.prefix === null ||
      units.some((u) => u?.chip !== first.unit?.chip) ||
      new Set(units.map((u) => u?.n)).size !== units.length
    )
      throw new Error('addPackage: not distinct elements of one chip');
    const pkg = nextFree(new Set(doc.parts.map((p) => p.designator)), first.prefix);
    let next = doc;
    for (const { sym, at, id } of elements) {
      if (!isHmm(at.x) || !isHmm(at.y))
        throw new CommandError('bad-value', 'Position must be integer');
      const part: Part = {
        id,
        symbol: sym.id,
        x: at.x,
        y: at.y,
        rotation: at.rotation,
        mirror: at.mirror,
        designator: `${pkg}.${sym.unit?.n ?? 0}`,
        value: sym.defaultValue ?? '',
        labels: NO_LABEL_OFFSETS,
      };
      next = { ...withSnapshot(next, sym), parts: [...next.parts, part] };
    }
    return next;
  };
}

const withSnapshot = (doc: Doc, sym: SymbolDef): Doc =>
  doc.symbols[sym.id] ? doc : { ...doc, symbols: { ...doc.symbols, [sym.id]: sym } };

/**
 * Move, rotate or mirror a part (one command). Wires on its pins follow by the re-routing rule
 * (SPEC §2.4); a move keeps the connections. A move that would collapse a wire to a point is
 * rejected. Rotating or mirroring in place so that every pin lands on an old pin spot (ADR-023):
 * each wire end stays on its spot and goes over to the pin now there, so the connections change.
 */
export function transformPart(id: string, next: Placement): Command {
  return (doc) => {
    const old = requirePart(doc, id);
    if (!isHmm(next.x) || !isHmm(next.y))
      throw new CommandError('bad-value', 'Position must be integer');
    const part: Part = {
      ...old,
      x: next.x,
      y: next.y,
      rotation: next.rotation,
      mirror: next.mirror,
    };
    const moved = replacePart(doc, part);
    const swap = inPlaceSwap(doc, old, moved, part);
    const relabel = (e: WireEnd): WireEnd => {
      if (e.kind !== 'pin' || e.part !== id) return e;
      const to = swap.get(e.pin);
      return to === undefined ? e : { ...e, pin: to };
    };
    const endMove = (e: WireEnd): EndMove | null =>
      e.kind === 'pin' && e.part === id && !swap.has(e.pin)
        ? { to: pinPosition(moved, part, e.pin), axis: pinAxis(moved, part, e.pin) }
        : null;
    return rerouteWires(doc, moved, endMove, undefined, relabel).doc;
  };
}

/**
 * Pin → the pin that stands on its old spot after an in-place rotation or mirror (ADR-023).
 * Only when the pins land exactly on the old spots: otherwise a wire following its pin could
 * meet a wire that stayed, so every wire follows its pin. Empty for a move: a part shifted by
 * the distance between its pins keeps its wires.
 */
function inPlaceSwap(doc: Doc, old: Part, moved: Doc, part: Part): Map<string, string> {
  const swap = new Map<string, string>();
  if (old.x !== part.x || old.y !== part.y) return swap;
  const pins = symbolOf(doc, old).pins;
  for (const pin of pins) {
    const at = pinPosition(doc, old, pin.id);
    const there = pins.find((q) => samePoint(pinPosition(moved, part, q.id), at));
    if (!there) return new Map();
    if (there.id !== pin.id) swap.set(pin.id, there.id);
  }
  return swap;
}

/**
 * Re-route every wire with a moved end (SPEC §2.4, steps 1–4): `before` gives the old path,
 * `endMove` the new place of an end (null — it stays). A moved free end takes its new place.
 * A wire that would collapse to a point rejects the command. Then the T-junctions slide
 * along their rails (step 5); nodes in `fixed` moved themselves and stay where they are.
 * `rerouted` is false when no wire had a moved end.
 */
export function rerouteWires(
  before: Doc,
  moved: Doc,
  endMove: (end: WireEnd, wire: Wire) => EndMove | null,
  fixed?: ReadonlySet<string>,
  relabel: (end: WireEnd) => WireEnd = (e) => e,
): { doc: Doc; rerouted: boolean } {
  // A part moving towards a node pushes it (ADR-028); a push that breaks a wire is dropped.
  const pushes = pushedNodes(
    before,
    (e, w) => (e.kind === 'pin' ? (endMove(e, w)?.to ?? null) : null),
    fixed,
  );
  for (;;) {
    const routed = routeAll(before, moved, endMove, relabel, pushes);
    const bad = brokenPushes(before, routed.doc, pushes);
    if (bad.length === 0) {
      const degenerate = routed.degenerate;
      if (degenerate)
        throw new CommandError('degenerate-wire', `Wire ${degenerate} would collapse to a point`);
      const held = new Set([...(fixed ?? []), ...pushes.keys()]);
      const slid = slideJunctions(routed.doc, routed.ids, held);
      return { doc: splitDoubledPins(slid, routed.pins), rerouted: routed.ids.size > 0 };
    }
    for (const id of bad) pushes.delete(id);
  }
}

/**
 * One pass of `rerouteWires` with the given node pushes. Returns the new document, the ids of
 * the re-routed wires, the moved pins (keys `part:pin`) and the first wire that collapsed.
 */
function routeAll(
  before: Doc,
  moved: Doc,
  endMove: (end: WireEnd, wire: Wire) => EndMove | null,
  relabel: (end: WireEnd) => WireEnd,
  pushes: ReadonlyMap<string, Push>,
): { doc: Doc; ids: Set<string>; pins: Set<string>; degenerate: string | null } {
  const ids = new Set<string>();
  const pins = new Set<string>();
  let degenerate: string | null = null;
  const moveOf = (e: WireEnd, w: Wire): EndMove | null => {
    const push = e.kind === 'node' ? pushes.get(e.node) : undefined;
    if (!push) return endMove(e, w);
    const at = endPosition(before, e);
    return { to: { x: at.x + push.by.x, y: at.y + push.by.y }, axis: null };
  };
  const wires = before.wires.map((old) => {
    const a = moveOf(old.a, old);
    const b = moveOf(old.b, old);
    const w = { ...old, a: relabel(old.a), b: relabel(old.b) };
    if (!a && !b) return w.a === old.a && w.b === old.b ? old : w;
    // The old path, before the relabel: a relabelled end keeps its spot.
    const pts = rerouteWire(wirePoints(before, old), a, b);
    // A wire between pins of two parts that meet becomes a pin-to-pin joint (ADR-022).
    const joint = w.a.kind === 'pin' && w.b.kind === 'pin' && w.a.part !== w.b.part;
    if (isDegenerate(pts) && !joint) degenerate ??= w.id;
    ids.add(w.id);
    for (const [e, m] of [
      [w.a, a],
      [w.b, b],
    ] as const) {
      if (e.kind === 'pin' && m) pins.add(`${e.part}:${e.pin}`);
    }
    const free = (e: WireEnd, m: EndMove | null): WireEnd =>
      e.kind === 'free' && m ? { kind: 'free', at: m.to } : e;
    return { ...w, a: free(w.a, a), b: free(w.b, b), bends: pts.slice(1, -1) };
  });
  const nodes = moved.nodes.map((n) => {
    const push = pushes.get(n.id);
    return push ? { ...n, at: { x: n.at.x + push.by.x, y: n.at.y + push.by.y } } : n;
  });
  return { doc: { ...moved, nodes, wires }, ids, pins, degenerate };
}

export function movePart(id: string, dx: number, dy: number): Command {
  return (doc) => {
    const p = requirePart(doc, id);
    return transformPart(id, { ...p, x: p.x + dx, y: p.y + dy })(doc);
  };
}

/** 90° clockwise on the sheet, around the part origin. */
export function rotatePart(id: string): Command {
  return (doc) => {
    const p = requirePart(doc, id);
    return transformPart(id, { ...p, rotation: ((p.rotation + 90) % 360) as QuarterTurn })(doc);
  };
}

/**
 * Mirror on the sheet around the part origin. With placement "mirror → rotate":
 * horizontal (X): mirror toggles, rotation r → −r; vertical (Y): mirror toggles, r → 180° − r.
 */
export function mirroredPlacement(p: Placement, axis: 'x' | 'y'): Placement {
  const r = axis === 'x' ? (360 - p.rotation) % 360 : (540 - p.rotation) % 360;
  return { ...p, mirror: !p.mirror, rotation: r as QuarterTurn };
}

export function rotatedPlacement(p: Placement): Placement {
  return { ...p, rotation: ((p.rotation + 90) % 360) as QuarterTurn };
}

export function mirrorPart(id: string, axis: 'x' | 'y'): Command {
  return (doc) => transformPart(id, mirroredPlacement(requirePart(doc, id), axis))(doc);
}

/** Delete a part. Wire ends on its pins become free ends at the same spot (no dangling links). */
/**
 * A pin-to-pin joint on a pin of one of `parts` (ADR-022). Deleting such a part removes the
 * joint: a free end there would be a wire of zero length.
 */
export function jointOf(doc: Doc, w: Wire, parts: ReadonlySet<string>): boolean {
  const on = (e: WireEnd): boolean => e.kind === 'pin' && parts.has(e.part);
  return isPinJoint(doc, w) && (on(w.a) || on(w.b));
}

export function deletePart(id: string): Command {
  return (doc) => {
    requirePart(doc, id);
    return normalizeTopology(removeParts(doc, new Set([id]), doc.wires));
  };
}

/**
 * Remove `gone` parts and keep `wires` (owner, 2026-12-18). Wires that met on one pin of a removed
 * part stay connected: they go over to a pin that stays and was joined to it pin-to-pin
 * (ADR-022), otherwise to a new node; a single wire gets a free end. Pins of removed parts joined
 * pin-to-pin count as one pin. Joints on removed parts are dropped. Not normalised.
 */
export function removeParts(doc: Doc, gone: ReadonlySet<string>, wires: readonly Wire[]): Doc {
  const key = (e: { part: string; pin: string }): string => `${e.part}\u0000${e.pin}`;
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    const p = parent.get(k);
    if (p === undefined || p === k) return k;
    const root = find(p);
    parent.set(k, root);
    return root;
  };
  const survivors = new Map<string, (WireEnd & { kind: 'pin' })[]>();
  const joints = doc.wires.filter((w) => jointOf(doc, w, gone));
  for (const w of joints) {
    if (w.a.kind !== 'pin' || w.b.kind !== 'pin') continue;
    parent.set(find(key(w.a)), find(key(w.b)));
  }
  for (const w of joints) {
    for (const e of [w.a, w.b]) {
      if (e.kind !== 'pin' || gone.has(e.part)) continue;
      const g = find(key(e));
      const list = survivors.get(g) ?? [];
      if (!list.some((s) => sameEnd(s, e))) survivors.set(g, [...list, e]);
    }
  }
  const kept = wires.filter((w) => !jointOf(doc, w, gone));
  const counts = new Map<string, number>();
  for (const w of kept) {
    for (const e of [w.a, w.b]) {
      if (e.kind === 'pin' && gone.has(e.part)) {
        const g = find(key(e));
        counts.set(g, (counts.get(g) ?? 0) + 1);
      }
    }
  }
  const nodeIds = new Set(doc.nodes.map((n) => n.id));
  const wireIds = new Set(doc.wires.map((w) => w.id));
  const fresh = (taken: Set<string>, base: string): string => {
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return id;
  };
  const nodes = [...doc.nodes];
  const extra: Wire[] = [];
  const hubs = new Map<string, WireEnd>();
  const hubOf = (e: WireEnd & { kind: 'pin' }): WireEnd => {
    const g = find(key(e));
    const known = hubs.get(g);
    if (known) return known;
    const pin = survivors.get(g)?.[0];
    let hub: WireEnd;
    if (pin) hub = pin;
    else if ((counts.get(g) ?? 0) >= 2) {
      const id = fresh(nodeIds, `${e.part}-${e.pin}`);
      nodes.push({ id, at: endPosition(doc, e) });
      hub = { kind: 'node', node: id };
    } else hub = { kind: 'free', at: endPosition(doc, e) };
    hubs.set(g, hub);
    return hub;
  };
  // Pins that met only through a removed pin stay joined to each other.
  for (const [pin, ...others] of survivors.values()) {
    if (!pin) continue;
    for (const o of others) {
      const id = fresh(wireIds, `${pin.part}-${pin.pin}-j`);
      extra.push({ id, a: pin, b: o, bends: [] });
    }
  }
  const move = (e: WireEnd): WireEnd => (e.kind === 'pin' && gone.has(e.part) ? hubOf(e) : e);
  return {
    ...doc,
    parts: doc.parts.filter((p) => !gone.has(p.id)),
    nodes,
    wires: [...kept.map((w) => ({ ...w, a: move(w.a), b: move(w.b) })), ...extra],
  };
}

/** Add a finished wire. Corners are normalised; the path must not be a point (slanted segments are allowed, ADR-024). */
export function addWire(wire: Wire): Command {
  return (doc) => {
    if (doc.wires.some((w) => w.id === wire.id))
      throw new CommandError('bad-wire', 'Duplicate wire id');
    if (sameEnd(wire.a, wire.b))
      throw new CommandError('bad-wire', 'Wire starts and ends on the same point');
    let pts;
    try {
      pts = normalizePath(wirePoints(doc, wire));
    } catch {
      throw new CommandError('bad-wire', 'Wire end refers to a missing object');
    }
    if (isDegenerate(pts) || !hasNoZeroSegment(pts)) {
      throw new CommandError('bad-wire', 'Wire has a zero-length segment');
    }
    return { ...doc, wires: [...doc.wires, { ...wire, bends: pts.slice(1, -1) }] };
  };
}

/** Base line thickness, hundredths of a mm (SPEC §4). */
export function setBase(base: number): Command {
  return (doc) => {
    if (!isHmm(base) || base < 5 || base > 200)
      throw new CommandError('bad-value', 'Base out of range');
    return { ...doc, style: { ...doc.style, base } };
  };
}

/**
 * Part size (ADR-031): every part but chips and modules is drawn at `scale` %. Wires on their
 * pins follow the pins, as when a part moves (SPEC §2.4); a wire that would collapse to a point
 * rejects the command.
 */
export function setPartScale(scale: PartScale): Command {
  return (doc) => {
    if (!PART_SCALES.includes(scale)) throw new CommandError('bad-value', 'Bad part size');
    if (scale === doc.style.partScale) return doc;
    const grown: Doc = { ...doc, style: { ...doc.style, partScale: scale } };
    // A part slides along its leads when a pin would run past the corner of its wire; a part
    // that has no room either way refuses the size (the author, 2026-11-26).
    const fits = grown.parts.map((p) => ({ p, ...fitShift(doc, grown, p) }));
    const crowded = fits.filter((f) => !f.fits).map((f) => partName(doc, f.p));
    if (crowded.length > 0)
      throw new CommandError('parts-crowded', 'No room for the parts', crowded.join(', '));
    const moved: Doc = {
      ...grown,
      parts: fits.map(({ p, shift: t }) =>
        t.x === 0 && t.y === 0 ? p : { ...p, x: p.x + t.x, y: p.y + t.y },
      ),
    };
    const endMove = (e: WireEnd): EndMove | null => {
      if (e.kind !== 'pin') return null;
      const old = doc.parts.find((p) => p.id === e.part);
      const part = moved.parts.find((p) => p.id === e.part);
      if (!old || !part) return null;
      const to = pinPosition(moved, part, e.pin);
      return samePoint(to, pinPosition(doc, old, e.pin))
        ? null
        : { to, axis: pinAxis(moved, part, e.pin) };
    };
    const landing = pinsOnNodes(doc, moved);
    try {
      const routed = landing.connect(rerouteWires(landing.before, landing.moved, endMove).doc);
      const out = stepAside(doc, routed);
      // A pin that ran past the end of its wire: the wire turns back over the lead (it sticks
      // out, or two parts run into each other). No room at this size.
      // Only what this change did: a wire already lying so does not block any size.
      const already = backOverLead(doc);
      const back = [...backOverLead(out)].filter(([k]) => !already.has(k)).map(([, n]) => n);
      if (back.length > 0)
        throw new CommandError(
          'parts-crowded',
          'No room for the parts',
          [...new Set(back)].sort().join(', '),
        );
      return out;
    } catch (e) {
      if (!(e instanceof CommandError) || e.code !== 'degenerate-wire') throw e;
      throw new CommandError('parts-crowded', e.message, crowdedParts(doc, e.message));
    }
  };
}

/**
 * A straight wire that left a pin sideways gets, when the pin grew out along its lead, its corner
 * right at the pin: the wire turns back over the lead and meets it above the pin's dot. The corner
 * goes to the middle of the wire instead (a step), so the wire still leaves the pin sideways.
 * Only for the one wire leaving a pin sideways: a rail through the pin does not bend round it.
 * `before` — the document before the size change, `doc` — after the re-routing.
 */
function stepAside(before: Doc, doc: Doc): Doc {
  const straight = new Set(
    before.wires.filter((w) => w.bends.length === 0 && !isPinJoint(before, w)).map((w) => w.id),
  );
  // Wires leaving each pin sideways: a pin with a rail through it (two of them) does not step.
  const sideways = new Map<string, number>();
  for (const w of before.wires) {
    if (isPinJoint(before, w)) continue;
    const pts = wirePoints(before, w);
    for (const [e, p, q] of [
      [w.a, pts[0], pts[1]],
      [w.b, pts[pts.length - 1], pts[pts.length - 2]],
    ] as const) {
      if (e.kind !== 'pin' || !p || !q) continue;
      const u = pinOutward(before, findPart(before, e.part), e.pin);
      if ((q.x - p.x) * u.x + (q.y - p.y) * u.y !== 0) continue;
      const key = `${e.part}:${e.pin}`;
      sideways.set(key, (sideways.get(key) ?? 0) + 1);
    }
  }
  const wires = doc.wires.map((w) => {
    if (!straight.has(w.id) || w.bends.length !== 1) return w;
    const pts = wirePoints(doc, w);
    for (const side of ['a', 'b'] as const) {
      const e = w[side];
      const [p, c, n] = side === 'a' ? pts : [...pts].reverse();
      if (e.kind !== 'pin' || !p || !c || !n) continue;
      if ((sideways.get(`${e.part}:${e.pin}`) ?? 0) !== 1) continue;
      const part = doc.parts.find((x) => x.id === e.part);
      if (!part) continue;
      const u = pinOutward(doc, part, e.pin);
      const back = (c.x - p.x) * u.x + (c.y - p.y) * u.y;
      if (back >= 0) continue;
      // Sideways run from the corner to the far end, and the middle of it on the grid.
      const run = { x: n.x - c.x, y: n.y - c.y };
      const length = Math.abs(run.x) + Math.abs(run.y);
      const h = Math.floor(length / 2 / GRID) * GRID;
      if (h < GRID) continue;
      const v = { x: Math.sign(run.x) * h, y: Math.sign(run.y) * h };
      const step = [
        { x: p.x + v.x, y: p.y + v.y },
        { x: c.x + v.x, y: c.y + v.y },
      ];
      return { ...w, bends: side === 'a' ? step : [...step].reverse() };
    }
    return w;
  });
  return { ...doc, wires };
}

/** How the refusal names a part: its designator, or its symbol's name (a ground, a label). */
const partName = (doc: Doc, part: Part): string =>
  part.designator ?? doc.symbols[part.symbol]?.name.ru ?? part.id;

/** Length of the lead drawn to a pin (the symbol's `pin` line ending on it); 0 when none. */
function leadLength(doc: Doc, part: Part, pinId: string): number {
  const sym = symbolOf(doc, part);
  const at = sym.pins.find((p) => p.id === pinId)?.at;
  if (!at) return 0;
  for (const g of sym.graphics) {
    if (g.kind !== 'line' || g.role !== 'pin') continue;
    if (samePoint(g.to, at) || samePoint(g.from, at))
      return Math.abs(g.to.x - g.from.x) + Math.abs(g.to.y - g.from.y);
  }
  return 0;
}

/**
 * Wire ends that leave a pin back along its lead (`wire:side` → part name): the pin ran past the
 * corner or node its wire turned at, and the wire sticks out over the lead. A straight wire
 * between two pins may lie back over the two leads (the pins passed each other, nothing shows)
 * as long as neither pin reaches into the other part's body.
 */
function backOverLead(doc: Doc): Map<string, string> {
  const out = new Map<string, string>();
  for (const w of doc.wires) {
    if (isPinJoint(doc, w)) continue;
    const pts = wirePoints(doc, w);
    for (const side of ['a', 'b'] as const) {
      const e = w[side];
      const ordered = side === 'a' ? pts : [...pts].reverse();
      const [p, q] = ordered;
      if (e.kind !== 'pin' || !p || !q) continue;
      const part = doc.parts.find((x) => x.id === e.part);
      if (!part) continue;
      const u = pinOutward(doc, part, e.pin);
      const along = (q.x - p.x) * u.x + (q.y - p.y) * u.y;
      const across = (q.x - p.x) * u.y - (q.y - p.y) * u.x;
      if (along >= 0 || across !== 0) continue;
      const other = side === 'a' ? w.b : w.a;
      if (pts.length === 2 && other.kind === 'pin') {
        const them = doc.parts.find((x) => x.id === other.part);
        if (
          them &&
          -along <= Math.min(leadLength(doc, part, e.pin), leadLength(doc, them, other.pin))
        )
          continue;
      }
      out.set(`${w.id}:${side}`, partName(doc, part));
    }
  }
  return out;
}

/**
 * A grown pin that lands right on the node its straight wire ran to (ADR-031) takes the node's
 * place: the short wire goes, the node's other wires end on the pin (a pin with two wires has a
 * dot). While the wires are re-routed those ends are free ends on the node's spot, which is the
 * pin's new spot; `connect` puts them on the pin.
 */
function pinsOnNodes(
  before: Doc,
  moved: Doc,
): { before: Doc; moved: Doc; connect: (doc: Doc) => Doc } {
  const land = new Map<string, WireEnd>();
  const gone = new Set<string>();
  for (const w of before.wires) {
    if (w.bends.length > 0) continue;
    for (const [pin, node] of [
      [w.a, w.b],
      [w.b, w.a],
    ] as const) {
      if (pin.kind !== 'pin' || node.kind !== 'node' || land.has(node.node)) continue;
      const part = moved.parts.find((p) => p.id === pin.part);
      const at = before.nodes.find((n) => n.id === node.node)?.at;
      if (!part || !at || !samePoint(pinPosition(moved, part, pin.pin), at)) continue;
      land.set(node.node, pin);
      gone.add(w.id);
    }
  }
  if (land.size === 0) return { before, moved, connect: (d) => d };
  const freed = new Map<string, WireEnd>();
  const free = (w: Wire, side: 'a' | 'b'): WireEnd => {
    const e = w[side];
    const pin = e.kind === 'node' ? land.get(e.node) : undefined;
    if (!pin) return e;
    freed.set(`${w.id}:${side}`, pin);
    return { kind: 'free', at: endPosition(before, e) };
  };
  const strip = (d: Doc): Doc => ({
    ...d,
    wires: d.wires
      .filter((w) => !gone.has(w.id))
      .map((w) => ({ ...w, a: free(w, 'a'), b: free(w, 'b') })),
    nodes: d.nodes.filter((n) => !land.has(n.id)),
  });
  const connect = (d: Doc): Doc => ({
    ...d,
    wires: d.wires.map((w) => ({
      ...w,
      a: freed.get(`${w.id}:a`) ?? w.a,
      b: freed.get(`${w.id}:b`) ?? w.b,
    })),
  });
  return { before: strip(before), moved: strip(moved), connect };
}

/** Designators of the parts on the wire named in a collapse message (`Wire <id> would …`). */
function crowdedParts(doc: Doc, message: string): string | undefined {
  const id = /^Wire (\S+) /.exec(message)?.[1];
  const wire = doc.wires.find((w) => w.id === id);
  if (!wire) return undefined;
  const names = [wire.a, wire.b].flatMap((e) =>
    e.kind === 'pin' ? [doc.parts.find((p) => p.id === e.part)?.designator ?? null] : [],
  );
  const shown = names.filter((n): n is string => n !== null);
  return shown.length > 0 ? shown.join(', ') : undefined;
}

/** Changing the format does not scale the content (SPEC §4). */
export function setPage(page: PageSetup): Command {
  return (doc) => ({ ...doc, page });
}

/**
 * Rename a part. An element of a chip (ADR-018) takes `DDn.k`: `k` is an element of the same kind
 * (`kind` lists them; the part turns into that element, its pins and wires stay), and package
 * `DDn` is either new or holds the same chip. The element takes the marking of its package.
 */
export function setDesignator(id: string, text: string, kind: readonly SymbolDef[] = []): Command {
  return (doc) => {
    const p = requirePart(doc, id);
    const value = text.trim();
    if (p.designator === null) throw new CommandError('bad-value', 'This part has no designator');
    if (value === '') throw new CommandError('designator-empty', 'Designator is empty');
    const sym = doc.symbols[p.symbol];
    if (!sym?.unit) {
      const plain = splitDesignator(value);
      if (
        !isDesignatorFree(doc, value, id) ||
        (plain.n !== null && packageChip(doc, plain.pkg, id) !== undefined)
      )
        throw new CommandError('designator-taken', `Designator ${value} is taken`);
      return replacePart(doc, { ...p, designator: value });
    }
    const { pkg, n } = splitDesignator(value);
    const target =
      n === sym.unit.n ? sym : kind.find((s) => s.unit?.n === n && s.unit.kind === sym.unit?.kind);
    if (n === null || !target || !new RegExp(`^${sym.prefix ?? ''}\\d+$`).test(pkg))
      throw new CommandError('designator-format', `${value} is not an element of this kind`);
    const wired = doc.wires.flatMap((w) =>
      [w.a, w.b].flatMap((e) => (e.kind === 'pin' && e.part === id ? [e.pin] : [])),
    );
    if (wired.some((pin) => !target.pins.some((q) => q.id === pin)))
      throw new CommandError(
        'designator-pins',
        `${value} has no pin for a wire of ${p.designator}`,
      );
    const chip = packageChip(doc, pkg, id);
    if (!isDesignatorFree(doc, value, id) || (chip !== undefined && chip !== sym.unit.chip))
      throw new CommandError('designator-taken', `Designator ${value} is taken`);
    return replacePart(withSnapshot(doc, target), {
      ...p,
      symbol: target.id,
      designator: value,
      value: packageValue(doc, pkg, id) ?? p.value,
    });
  };
}

/** Set the value; on an element of a chip — the marking of the whole package (ADR-018). */
export function setValue(id: string, text: string): Command {
  // A value of spaces only is no value: it would print an empty label and an empty list row.
  return (doc) => {
    const value = text.trim() === '' ? '' : text;
    const ids = new Set(packageOf(doc, requirePart(doc, id)));
    return { ...doc, parts: doc.parts.map((p) => (ids.has(p.id) ? { ...p, value } : p)) };
  };
}

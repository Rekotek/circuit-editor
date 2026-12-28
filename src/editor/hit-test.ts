import type { WireTarget } from '../commands/wires.ts';
import type { Doc, Part, Wire } from '../model/document.ts';
import {
  isPinJoint,
  isSlanted,
  partBounds,
  pinPosition,
  segments,
  symbolOf,
  wirePoints,
} from '../model/geometry.ts';
import { BOM_ITEM, type SelItem } from '../model/selection.ts';
import { nearestOnPath, onPath } from '../model/topology.ts';
import { textBounds, wireBounds, type Box } from '../model/warnings.ts';
import type { Point } from '../units/index.ts';

export interface PinHit {
  readonly part: string;
  readonly pin: string;
  readonly at: Point;
}

/** Something a wire can start from or end on, with its exact position. */
export interface SnapHit {
  readonly target: WireTarget;
  readonly at: Point;
}

const dist = (p: Point, q: Point): number => Math.hypot(p.x - q.x, p.y - q.y);

/** Nearest pin within `radius` (hundredths of a mm). */
export function pinAt(doc: Doc, p: Point, radius: number): PinHit | null {
  let best: PinHit | null = null;
  let bestD = radius;
  for (const part of doc.parts) {
    for (const pin of symbolOf(doc, part).pins) {
      const at = pinPosition(doc, part, pin.id);
      const d = dist(at, p);
      if (d <= bestD) {
        bestD = d;
        best = { part: part.id, pin: pin.id, at };
      }
    }
  }
  return best;
}

/** Topmost part whose bounds (grown by `pad`) contain p. */
export function partAt(doc: Doc, p: Point, pad: number): Part | null {
  for (let i = doc.parts.length - 1; i >= 0; i--) {
    const part = doc.parts[i];
    if (!part) continue;
    if (inBox(partBounds(doc, part), p, pad)) return part;
  }
  return null;
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  const t =
    len2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2));
  return dist(p, { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
}

/** Topmost wire within `radius` of p. */
export function wireAt(doc: Doc, p: Point, radius: number): Wire | null {
  for (let i = doc.wires.length - 1; i >= 0; i--) {
    const w = doc.wires[i];
    // A pin-to-pin joint is invisible (ADR-022): the click goes to the part.
    if (!w || isPinJoint(doc, w)) continue;
    if (segments(wirePoints(doc, w)).some(([a, b]) => distToSegment(p, a, b) <= radius)) return w;
  }
  return null;
}

/** Index of the wire's segment nearest to p (segment i runs from point i to point i + 1). */
export function segmentAt(doc: Doc, wire: Wire, p: Point): number {
  let best = 0;
  let bestD = Infinity;
  segments(wirePoints(doc, wire)).forEach(([a, b], i) => {
    const d = distToSegment(p, a, b);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export function inBox(b: Box, p: Point, pad = 0): boolean {
  return p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad;
}

export const boxInside = (inner: Box, outer: Box): boolean =>
  inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;

/**
 * What a wire end snaps to at p, by priority: pin, node, free wire end; with `wires` also a
 * point of a wire — the grid-snapped cursor moved onto the wire (T-branch, SPEC §2.4).
 */
export function snapAt(
  doc: Doc,
  p: Point,
  snapped: Point,
  radii: { pin: number; wire: number },
  wires: boolean,
): SnapHit | null {
  const pin = pinAt(doc, p, radii.pin);
  if (pin) return { target: { kind: 'pin', part: pin.part, pin: pin.pin }, at: pin.at };
  for (const n of doc.nodes)
    if (dist(n.at, p) <= radii.pin) return { target: { kind: 'node', node: n.id }, at: n.at };
  for (const w of doc.wires) {
    for (const e of [w.a, w.b]) {
      if (e.kind === 'free' && dist(e.at, p) <= radii.pin)
        return { target: { kind: 'wire', wire: w.id, at: e.at }, at: e.at };
    }
  }
  if (!wires) return null;
  const w = wireAt(doc, p, radii.wire);
  if (!w) return null;
  const pts = wirePoints(doc, w);
  // Near a slanted segment (ADR-024) only a grid point lying exactly on it is a target: the
  // cursor does not jump to the segment's far end.
  const [a, b] = segments(pts)[segmentAt(doc, w, p)] ?? [];
  if (a && b && isSlanted(a, b) && !onPath([a, b], snapped)) return null;
  const at = nearestOnPath(pts, snapped);
  return { target: { kind: 'wire', wire: w.id, at }, at };
}

/** Laid-out boxes the hit test needs beyond the model (null without fonts: unit tests). */
export interface HitBoxes {
  readonly bom: Box | null;
  /** Text blocks grown down to their last line; a block missing here is hit by its frame. */
  readonly texts?: readonly { readonly id: string; readonly box: Box }[];
}

/**
 * Topmost selectable object at p: part, wire, text block, parts list. A text block is hit on its
 * frame line too and on lines that overflow below it (`radii.text` around the box).
 */
export function itemAt(
  doc: Doc,
  boxes: HitBoxes | null,
  p: Point,
  radii: { part: number; wire: number; text: number },
): SelItem | null {
  const part = partAt(doc, p, radii.part);
  if (part) return { kind: 'part', id: part.id };
  const wire = wireAt(doc, p, radii.wire);
  if (wire) return { kind: 'wire', id: wire.id };
  for (let i = doc.texts.length - 1; i >= 0; i--) {
    const t = doc.texts[i];
    if (!t) continue;
    const box = boxes?.texts?.find((b) => b.id === t.id)?.box ?? textBounds(t);
    if (inBox(box, p, radii.text)) return { kind: 'text', id: t.id };
  }
  const bom = boxes?.bom;
  if (bom && inBox(bom, p)) return BOM_ITEM;
  return null;
}

/** Everything that lies wholly inside the box (rubber-band selection). */
export function itemsInside(doc: Doc, bom: Box | null, box: Box): SelItem[] {
  return [
    ...doc.parts
      .filter((p) => boxInside(partBounds(doc, p), box))
      .map((p) => ({ kind: 'part' as const, id: p.id })),
    ...doc.wires
      .filter((w) => !isPinJoint(doc, w) && boxInside(wireBounds(doc, w), box))
      .map((w) => ({ kind: 'wire' as const, id: w.id })),
    ...doc.texts
      .filter((t) => boxInside(textBounds(t), box))
      .map((t) => ({ kind: 'text' as const, id: t.id })),
    ...(bom && boxInside(bom, box) ? [BOM_ITEM] : []),
  ];
}

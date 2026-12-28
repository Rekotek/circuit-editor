import type { Point } from '../units/index.ts';
import { netFinder, nodeKey, pinKey, wireKey } from './connectivity.ts';
import type { Doc } from './document.ts';
import {
  boundsOf,
  partBounds,
  pinPosition,
  samePoint,
  symbolOf,
  wirePoints,
  type Box,
} from './geometry.ts';
import { pageSize } from './page.ts';
import { onPath } from './topology.ts';

/** Editor warnings that need no font metrics (SPEC §2.4, §4). Never part of the scene or the PDF. */

/** Free wire ends: allowed, but marked. */
export function freeEnds(doc: Doc): Point[] {
  return doc.wires.flatMap((w) => [w.a, w.b]).flatMap((e) => (e.kind === 'free' ? [e.at] : []));
}

/**
 * "Touch without connection": a point of one conductor (a pin, a node, a wire end or corner)
 * lies on another conductor (a pin, a node, any point of a wire) and they are in different nets.
 * A plain crossing of two wire segments is not a touch.
 */
export function touches(doc: Doc): Point[] {
  const net = netFinder(doc);
  const points: { key: string; at: Point }[] = [];
  for (const part of doc.parts) {
    for (const pin of symbolOf(doc, part).pins) {
      points.push({ key: pinKey(part.id, pin.id), at: pinPosition(doc, part, pin.id) });
    }
  }
  for (const n of doc.nodes) points.push({ key: nodeKey(n.id), at: n.at });
  const paths = doc.wires.map((w) => {
    const key = wireKey(w.id);
    return { key, net: net(key), pts: wirePoints(doc, w) };
  });
  for (const p of paths) for (const at of p.pts) points.push({ key: p.key, at });
  // The net of every point once, not once per pair.
  const nets = points.map((p) => net(p.key));

  const found = new Map<string, Point>();
  points.forEach((p, i) => {
    const mine = nets[i];
    const hit =
      points.some((q, k) => nets[k] !== mine && samePoint(p.at, q.at)) ||
      paths.some((w) => w.net !== mine && onPath(w.pts, p.at));
    if (hit) found.set(`${p.at.x},${p.at.y}`, p.at);
  });
  return [...found.values()];
}

export type { Box };

export type BoundsLevel = 'ok' | 'margin' | 'page';

/** Where a box sits: inside the margins, over a margin, or off the sheet. */
export function boundsLevel(doc: Doc, b: Box): BoundsLevel {
  const page = pageSize(doc.page.format, doc.page.orientation);
  const m = doc.page.margin;
  if (b.x0 < 0 || b.y0 < 0 || b.x1 > page.width || b.y1 > page.height) return 'page';
  if (b.x0 < m || b.y0 < m || b.x1 > page.width - m || b.y1 > page.height - m) return 'margin';
  return 'ok';
}

export function wireBounds(doc: Doc, wire: Doc['wires'][number]): Box {
  return boundsOf(wirePoints(doc, wire));
}

export const textBounds = (t: Doc['texts'][number]): Box => ({
  x0: t.x,
  y0: t.y,
  x1: t.x + t.w,
  y1: t.y + t.h,
});

/** Parts, wires and text blocks that leave the margins or the sheet. */
export function outOfBounds(doc: Doc): { box: Box; level: Exclude<BoundsLevel, 'ok'> }[] {
  const boxes = [
    ...doc.parts.map((p) => partBounds(doc, p)),
    ...doc.wires.map((w) => wireBounds(doc, w)),
    ...doc.texts.map(textBounds),
  ];
  return boxes.flatMap((box) => {
    const level = boundsLevel(doc, box);
    return level === 'ok' ? [] : [{ box, level }];
  });
}

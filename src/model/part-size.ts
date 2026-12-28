import type { Point } from '../units/index.ts';
import { GRID, type PinDef, type SymbolDef, type SymbolGraphic } from './symbol.ts';

/**
 * Part size (ADR-031): the document draws its parts at 100–200 % in steps of 25, apart from the line
 * thickness. The snapshot in the document stays as it is; `sizedSymbol` gives the definition the
 * document draws and connects. Line thickness, text and dashes do not grow.
 */
export const PART_SCALES = [100, 125, 150, 175, 200] as const;
export type PartScale = (typeof PART_SCALES)[number];
export const DEFAULT_PART_SCALE: PartScale = 100;

/** Chips and modules (a marking for a value) keep their size: their pin pitch is 2.5 mm. */
export function isSizable(sym: SymbolDef): boolean {
  return !sym.valueIsMarking;
}

/**
 * Coordinate across the lead of each pin, per axis: `x` of the pins pointing up or down, `y` of
 * those pointing left or right. Scaling must keep these on the grid.
 */
function acrossLeads(pins: readonly PinDef[]): { x: number[]; y: number[] } {
  const x: number[] = [];
  const y: number[] = [];
  for (const p of pins) {
    if (p.dir === 'up' || p.dir === 'down') x.push(p.at.x);
    else y.push(p.at.y);
  }
  return { x, y };
}

const onGrid = (v: number): boolean => Math.round(v) % GRID === 0 && Number.isInteger(v);

/** The same values on both sides of zero, counted with repeats. */
export function isSymmetric(values: readonly number[]): boolean {
  const key = (v: readonly number[]) => [...v].sort((a, b) => a - b).join(',');
  return key(values) === key(values.map((v) => -v + 0));
}

/**
 * Centre of scaling on one axis, in steps of 0.25 mm: the one that puts the most coordinates
 * across a lead back on the grid, nearest 0 among equals. `exact` — it puts all of them there.
 */
function axisCentre(across: readonly number[], k: number): { c: number; exact: boolean } {
  // A symbol symmetric across this axis stays symmetric: it scales around its middle.
  if (isSymmetric(across)) return { c: 0, exact: across.every((p) => onGrid(k * p)) };
  let best = { c: 0, hits: -1 };
  for (let i = 0; i < (4 * GRID) / 25; i++) {
    for (const c of i === 0 ? [0] : [25 * i, -25 * i]) {
      const hits = across.filter((p) => onGrid(c + k * (p - c))).length;
      if (hits > best.hits) best = { c, hits };
    }
  }
  return { c: best.c, exact: best.hits === across.length };
}

/**
 * Centre of scaling of a symbol; null when no centre keeps all its pins on the grid (the relay at
 * 150 %): then the leads of the pins left off it shift sideways onto the grid.
 */
export function scaleCentre(sym: SymbolDef, scale: PartScale): Point | null {
  const c = centreOf(sym, scale);
  return c.exact ? c.at : null;
}

function centreOf(sym: SymbolDef, scale: PartScale): { at: Point; exact: boolean } {
  const k = scale / 100;
  const across = acrossLeads(sym.pins);
  const x = axisCentre(across.x, k);
  const y = axisCentre(across.y, k);
  return { at: { x: x.c, y: y.c }, exact: x.exact && y.exact };
}

/** Halves away from zero, so that −2.5 and 2.5 go to −3 and 3: a symmetric symbol stays so. */
const half = (n: number): number => (n < 0 ? -Math.round(-n) : Math.round(n));

const roundTo = (v: number, step: number, how: (n: number) => number): number =>
  how(v / step) * step;

function build(sym: SymbolDef, scale: PartScale): SymbolDef {
  const k = scale / 100;
  const c = centreOf(sym, scale).at;
  const s = (p: Point): Point => ({
    x: half(c.x + k * (p.x - c.x)) + 0,
    y: half(c.y + k * (p.y - c.y)) + 0,
  });
  // A pin lands on the grid: out along its lead, to the nearest line across it.
  const pins = sym.pins.map((pin) => {
    const at = s(pin.at);
    const x =
      pin.dir === 'right'
        ? roundTo(at.x, GRID, Math.ceil)
        : pin.dir === 'left'
          ? roundTo(at.x, GRID, Math.floor)
          : roundTo(at.x, GRID, half);
    const y =
      pin.dir === 'down'
        ? roundTo(at.y, GRID, Math.ceil)
        : pin.dir === 'up'
          ? roundTo(at.y, GRID, Math.floor)
          : roundTo(at.y, GRID, half);
    return { ...pin, at: { x: x + 0, y: y + 0 } };
  });
  // A lead goes with its pin: its pin end lands on the pin, and the whole lead shifts sideways
  // when the pin had to (a lead stays horizontal or vertical).
  const pinAt = (q: Point): number =>
    sym.pins.findIndex((pin) => pin.at.x === q.x && pin.at.y === q.y);
  const leadShift = (a: Point, b: Point): Point => {
    for (const q of [a, b]) {
      const pin = pins[pinAt(q)];
      if (!pin) continue;
      const to = s(q);
      if (a.x === b.x) return { x: pin.at.x - to.x, y: 0 };
      if (a.y === b.y) return { x: 0, y: pin.at.y - to.y };
    }
    return { x: 0, y: 0 };
  };
  const p = (q: Point, shift: Point = { x: 0, y: 0 }): Point => {
    const pin = pins[pinAt(q)];
    if (pin) return pin.at;
    const to = s(q);
    return { x: to.x + shift.x, y: to.y + shift.y };
  };
  const graphics = sym.graphics.map((g): SymbolGraphic => {
    switch (g.kind) {
      case 'line': {
        const shift = leadShift(g.from, g.to);
        return { ...g, from: p(g.from, shift), to: p(g.to, shift) };
      }
      case 'polyline':
        return { ...g, points: g.points.map((q) => p(q)) };
      case 'circle':
        return { ...g, center: s(g.center), r: half(g.r * k) };
      case 'rect': {
        const a = s({ x: g.x, y: g.y });
        const b = s({ x: g.x + g.w, y: g.y + g.h });
        return { ...g, x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
      }
      case 'sign':
      case 'text':
        return { ...g, at: s(g.at) };
    }
  });
  const { designator, value } = sym.labels;
  const label = labelAnchor(sym, graphics, s);
  return {
    ...sym,
    graphics,
    pins,
    labels: {
      ...sym.labels,
      designator: designator && label(designator),
      value: value && label(value),
    },
  };
}

interface Extent {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Extent of the body: the shapes, without pin leads and signs. */
function bodyOf(graphics: readonly SymbolGraphic[]): Extent | null {
  const pts: Point[] = [];
  for (const g of graphics) {
    if (g.kind === 'line' && g.role !== 'pin') pts.push(g.from, g.to);
    else if (g.kind === 'polyline') pts.push(...g.points);
    else if (g.kind === 'circle')
      pts.push(
        { x: g.center.x - g.r, y: g.center.y - g.r },
        { x: g.center.x + g.r, y: g.center.y + g.r },
      );
    else if (g.kind === 'rect') pts.push({ x: g.x, y: g.y }, { x: g.x + g.w, y: g.y + g.h });
  }
  if (pts.length === 0) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/**
 * A label anchor keeps its gap from the body: the label stays as close to the part as at 100 %
 * and does not run into its neighbours or the title. Along the other axis it follows the scale.
 */
function labelAnchor(
  sym: SymbolDef,
  graphics: readonly SymbolGraphic[],
  s: (p: Point) => Point,
): (a: Point) => Point {
  const body = bodyOf(sym.graphics);
  const grown = bodyOf(graphics);
  return (a) => {
    const to = s(a);
    if (!body || !grown) return to;
    const keep = (v: number, lo: number, hi: number, glo: number, ghi: number, fallback: number) =>
      v < lo ? glo - (lo - v) : v > hi ? ghi + (v - hi) : fallback;
    return Math.abs(a.y) >= Math.abs(a.x)
      ? { x: to.x, y: keep(a.y, body.y0, body.y1, grown.y0, grown.y1, to.y) }
      : { x: keep(a.x, body.x0, body.x1, grown.x0, grown.x1, to.x), y: to.y };
  };
}

const cache = new WeakMap<SymbolDef, Map<PartScale, SymbolDef>>();

/** The definition drawn at `scale`; the snapshot itself at 100 % and for chips and modules. */
export function sizedSymbol(sym: SymbolDef, scale: PartScale): SymbolDef {
  if (scale === 100 || !isSizable(sym)) return sym;
  let byScale = cache.get(sym);
  if (!byScale) {
    byScale = new Map();
    cache.set(sym, byScale);
  }
  let out = byScale.get(scale);
  if (!out) {
    out = build(sym, scale);
    byScale.set(scale, out);
  }
  return out;
}

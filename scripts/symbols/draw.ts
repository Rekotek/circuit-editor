// Small drawing helpers for symbol definitions. Coordinates: integers, hundredths of a mm, Y down.
import type { PinDef, SymbolGraphic } from '../../src/model/symbol.ts';

type Role = Extract<SymbolGraphic, { kind: 'line' }>['role'];
interface P {
  readonly x: number;
  readonly y: number;
}

export const line = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  role: Role = 'outline',
): SymbolGraphic => ({ kind: 'line', from: { x: x1, y: y1 }, to: { x: x2, y: y2 }, role });

export const dashed = (
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  role: Role = 'thin',
  dash: [number, number] = [100, 75],
): SymbolGraphic => ({
  kind: 'line',
  from: { x: x1, y: y1 },
  to: { x: x2, y: y2 },
  role,
  dash,
});

export const poly = (
  points: readonly (readonly [number, number])[],
  closed = false,
  role: Role = 'outline',
): SymbolGraphic => ({
  kind: 'polyline',
  points: points.map(([x, y]) => ({ x, y })),
  closed,
  role,
});

export const circle = (x: number, y: number, r: number, fill = false): SymbolGraphic => ({
  kind: 'circle',
  center: { x, y },
  r,
  role: 'outline',
  fill,
});

export const rect = (x: number, y: number, w: number, h: number): SymbolGraphic => ({
  kind: 'rect',
  x,
  y,
  w,
  h,
  role: 'outline',
});

export const sign = (x: number, y: number, text: string): SymbolGraphic => ({
  kind: 'sign',
  at: { x, y },
  text,
});

/** A small fixed caption (a pin letter next to its lead); stays horizontal. */
export const caption = (
  x: number,
  y: number,
  text: string,
  side: 'up' | 'down' | 'left' | 'right' = 'up',
): SymbolGraphic => ({ kind: 'text', at: { x, y }, text, side, small: true, turns: false });

/**
 * Arc as a polyline. Angles in degrees, 0° = +X, growing clockwise on the sheet (Y is down);
 * the ends are exact for multiples of 90°.
 */
export function arc(
  cx: number,
  cy: number,
  r: number,
  from: number,
  to: number,
  role: Role = 'outline',
): SymbolGraphic {
  const steps = Math.max(4, Math.round(Math.abs(to - from) / 10));
  const points: P[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    points.push({ x: Math.round(cx + r * Math.cos(a)), y: Math.round(cy + r * Math.sin(a)) });
  }
  return { kind: 'polyline', points, closed: false, role };
}

/** The two strokes of an open arrow head at `tip`, for a shaft coming from `from`. */
export function head(from: P, tip: P, length = 180, halfAngle = 25): SymbolGraphic[] {
  const base = Math.atan2(from.y - tip.y, from.x - tip.x);
  return [-halfAngle, halfAngle].map((d) => {
    const a = base + (d * Math.PI) / 180;
    return line(
      tip.x,
      tip.y,
      Math.round(tip.x + length * Math.cos(a)),
      Math.round(tip.y + length * Math.sin(a)),
      'arrow',
    );
  });
}

/** A shaft with an arrow head at its end. */
export const arrow = (x1: number, y1: number, x2: number, y2: number): SymbolGraphic[] => [
  line(x1, y1, x2, y2, 'arrow'),
  ...head({ x: x1, y: y1 }, { x: x2, y: y2 }),
];

export const pin = (
  id: string,
  x: number,
  y: number,
  dir: PinDef['dir'],
  power = false,
): PinDef => ({ id, name: id, at: { x, y }, dir, number: null, power, alt: [] });

/**
 * Outline of a body (a rectangle) that leaves a gap under each circle sitting on one of its
 * sides: an inversion circle is empty inside (GOST 2.743, the author 2026-11-27). Without
 * circles it is the plain rectangle, as before.
 */
export function bodyOutline(
  box: { x: number; y: number; w: number; h: number },
  circles: readonly { center: P; r: number }[],
  role: Role,
): SymbolGraphic[] {
  const { x, y, w, h } = box;
  if (circles.length === 0) return [{ kind: 'rect', x, y, w, h, role }];
  // Corners clockwise from the top left; each side runs from one corner to the next.
  const corners: P[] = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  const runs: P[][] = [[corners[0]!]];
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % 4]!;
    const dx = Math.sign(b.x - a.x);
    const dy = Math.sign(b.y - a.y);
    const along = (p: P): number => (p.x - a.x) * dx + (p.y - a.y) * dy;
    const length = along(b);
    const onSide = circles
      .filter((c) => {
        const t = along(c.center);
        const off = dx !== 0 ? c.center.y - a.y : c.center.x - a.x;
        return off === 0 && t > 0 && t < length;
      })
      .sort((p, q) => along(p.center) - along(q.center));
    for (const c of onSide) {
      runs.at(-1)!.push({ x: c.center.x - dx * c.r, y: c.center.y - dy * c.r });
      runs.push([{ x: c.center.x + dx * c.r, y: c.center.y + dy * c.r }]);
    }
    runs.at(-1)!.push(b);
  });
  if (runs.length === 1) return [{ kind: 'rect', x, y, w, h, role }];
  // The last run ends at the first corner, where the first run starts: one line through it.
  const last = runs.pop()!;
  runs[0] = [...last, ...runs[0]!.slice(1)];
  return runs.map((points) => ({ kind: 'polyline', points, closed: false, role }));
}

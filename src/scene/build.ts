import type { FontId, FontSet, TextAlign } from '../text/index.ts';
import { layoutBlock, layoutLabel, type BlockOptions } from '../text/index.ts';
import type { Point } from '../units/index.ts';
import { junctionDiameter, stroke, type LineStyle, type StrokeRole } from './style.ts';
import type { CirclePrim, LineCap, LinePrim, PolylinePrim, RectPrim, TextPrim } from './types.ts';

/** Small constructors that resolve stroke roles through a LineStyle. */

export function line(
  style: LineStyle,
  role: StrokeRole,
  from: Point,
  to: Point,
  cap: LineCap = 'round',
): LinePrim {
  return { kind: 'line', from, to, stroke: stroke(style, role, cap) };
}

export function polyline(
  style: LineStyle,
  role: StrokeRole,
  points: readonly Point[],
  closed = false,
): PolylinePrim {
  return { kind: 'polyline', points, closed, stroke: stroke(style, role) };
}

export function circle(style: LineStyle, role: StrokeRole, center: Point, r: number): CirclePrim {
  return { kind: 'circle', center, r, stroke: stroke(style, role), fill: false };
}

export function junction(style: LineStyle, center: Point): CirclePrim {
  return { kind: 'circle', center, r: junctionDiameter(style) / 2, fill: true };
}

export function rect(
  style: LineStyle,
  role: StrokeRole,
  x: number,
  y: number,
  w: number,
  h: number,
): RectPrim {
  return { kind: 'rect', x, y, w, h, stroke: stroke(style, role, 'butt'), fill: false };
}

/** Text block at (x, y) = its top-left corner. One TextPrim per line. */
export function textBlock(
  fonts: FontSet,
  font: FontId,
  text: string,
  at: Point,
  opts: BlockOptions,
): TextPrim[] {
  const block = layoutBlock(fonts[font], text, opts);
  return block.lines.map((l) => ({
    kind: 'text',
    origin: { x: at.x + l.x, y: at.y + l.y },
    font,
    size: opts.size,
    line: l,
  }));
}

/** Single-line label whose baseline anchor sits at `at`. */
export function label(
  fonts: FontSet,
  font: FontId,
  text: string,
  at: Point,
  size: number,
  align: TextAlign,
): TextPrim {
  const l = layoutLabel(fonts[font], text, size, align);
  return { kind: 'text', origin: { x: at.x + l.x, y: at.y + l.y }, font, size, line: l };
}

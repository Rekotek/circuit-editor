import type { FontId, ShapedLine } from '../text/index.ts';
import type { Hmm, Matrix, Point } from '../units/index.ts';

/**
 * Vector scene (ADR-005): everything is already resolved — stroke widths are numbers,
 * text is laid out. Renderers (SVG, PDF) only draw. Lengths in hundredths of a mm, Y down.
 */

export type LineCap = 'butt' | 'round' | 'square';

export interface Stroke {
  readonly width: number;
  readonly cap: LineCap;
  /** Dash pattern (on, off, …) in hundredths of a mm; absent = solid. */
  readonly dash?: readonly number[];
  /** Gray level, 0 = black (absent) … 1 = white. Only the sheet's cut mark uses it. */
  readonly gray?: number;
}

export interface LinePrim {
  readonly kind: 'line';
  readonly from: Point;
  readonly to: Point;
  readonly stroke: Stroke;
}

export interface PolylinePrim {
  readonly kind: 'polyline';
  readonly points: readonly Point[];
  readonly closed: boolean;
  readonly stroke: Stroke;
}

export interface CirclePrim {
  readonly kind: 'circle';
  readonly center: Point;
  readonly r: number;
  readonly stroke?: Stroke;
  readonly fill: boolean;
}

export interface RectPrim {
  readonly kind: 'rect';
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly stroke?: Stroke;
  readonly fill: boolean;
}

/**
 * One laid-out line of text. `origin` is the start of the baseline. Text is never mirrored and
 * never upside down; `vertical` text runs up the page from `origin` (read from the right side
 * of the sheet) — only pin names of a turned IC use it.
 */
export interface TextPrim {
  readonly kind: 'text';
  readonly origin: Point;
  readonly font: FontId;
  /** Em size. */
  readonly size: number;
  readonly line: ShapedLine;
  readonly vertical?: true;
}

export interface GroupPrim {
  readonly kind: 'group';
  readonly transform: Matrix;
  readonly children: readonly Prim[];
}

export type Prim = LinePrim | PolylinePrim | CirclePrim | RectPrim | TextPrim | GroupPrim;

export interface Scene {
  /** Page size. */
  readonly width: Hmm;
  readonly height: Hmm;
  readonly items: readonly Prim[];
}

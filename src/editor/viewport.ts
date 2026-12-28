import type { PageSize } from '../model/page.ts';
import type { Point } from '../units/index.ts';

/**
 * Canvas viewport: screen px = sheet hmm × scale + offset. Lives outside the document:
 * zoom and pan never reach the scene or the PDF.
 */
export interface Viewport {
  /** Screen px per hundredth of a mm. */
  readonly scale: number;
  /** Screen position (px, canvas-relative) of the sheet's top-left corner. */
  readonly ox: number;
  readonly oy: number;
}

/** 100 % = physical size on a 96 dpi screen. */
export const SCALE_AT_100 = 96 / 25.4 / 100;
export const MIN_ZOOM = 10;
export const MAX_ZOOM = 800;

export const zoomPercent = (v: Viewport): number => (v.scale / SCALE_AT_100) * 100;

const clampScale = (s: number): number =>
  Math.min(Math.max(s, (MIN_ZOOM / 100) * SCALE_AT_100), (MAX_ZOOM / 100) * SCALE_AT_100);

export function toSheet(v: Viewport, s: Point): Point {
  return { x: (s.x - v.ox) / v.scale, y: (s.y - v.oy) / v.scale };
}

export function toScreen(v: Viewport, p: Point): Point {
  return { x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy };
}

/** Scale to `scale`, keeping the sheet point under `at` (screen) in place. */
function scaleAround(v: Viewport, at: Point, scale: number): Viewport {
  const s = clampScale(scale);
  const k = s / v.scale;
  return { scale: s, ox: at.x - (at.x - v.ox) * k, oy: at.y - (at.y - v.oy) * k };
}

export function zoomAt(v: Viewport, at: Point, factor: number): Viewport {
  return scaleAround(v, at, v.scale * factor);
}

export function setZoomPercent(v: Viewport, percent: number, at: Point): Viewport {
  return scaleAround(v, at, (percent / 100) * SCALE_AT_100);
}

export function pan(v: Viewport, dx: number, dy: number): Viewport {
  return { ...v, ox: v.ox + dx, oy: v.oy + dy };
}

/** Whole sheet centred in the canvas with a margin in px. */
export function fitPage(page: PageSize, canvas: { w: number; h: number }, margin = 24): Viewport {
  const scale = clampScale(
    Math.min((canvas.w - 2 * margin) / page.width, (canvas.h - 2 * margin) / page.height),
  );
  return {
    scale,
    ox: (canvas.w - page.width * scale) / 2,
    oy: (canvas.h - page.height * scale) / 2,
  };
}

/** Grid of 2.5 mm (SPEC §4). */
export const GRID_STEP = 250;

export function snap(p: Point, step = GRID_STEP): Point {
  return { x: Math.round(p.x / step) * step + 0, y: Math.round(p.y / step) * step + 0 };
}

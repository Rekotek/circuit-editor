import type { Point } from '../units/index.ts';
import { line } from './build.ts';
import type { LineStyle } from './style.ts';
import type { Prim } from './types.ts';

export const SCALE_BAR_LENGTH = 10_000; // 100 mm
const STEP = 1_000; // 10 mm

export interface ScaleBarOptions {
  readonly axis: 'x' | 'y';
  /** Side of the ticks: −1 = above / left of the bar, +1 = below / right. */
  readonly side: -1 | 1;
  /** Tick lengths at 0, 50, 100 mm and at the other 10 mm marks. */
  readonly ticks: { readonly long: number; readonly short: number };
}

/**
 * A 100 mm control segment with a tick every 10 mm (SPEC §4).
 * Butt caps: the stroke ends exactly at the segment ends.
 */
export function scaleBar(style: LineStyle, from: Point, opts: ScaleBarOptions): Prim[] {
  const along = (t: number, across = 0): Point =>
    opts.axis === 'x'
      ? { x: from.x + t, y: from.y + across }
      : { x: from.x + across, y: from.y + t };
  const items: Prim[] = [line(style, 'outline', from, along(SCALE_BAR_LENGTH), 'butt')];
  for (let i = 0; i <= SCALE_BAR_LENGTH / STEP; i++) {
    const len = i % 5 === 0 ? opts.ticks.long : opts.ticks.short;
    items.push(line(style, 'thin', along(i * STEP, opts.side * len), along(i * STEP), 'butt'));
  }
  return items;
}

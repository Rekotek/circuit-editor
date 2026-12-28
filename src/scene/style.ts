import { strokeWidth, type LineStyle, type StrokeRole } from '../model/style.ts';
import type { LineCap, Stroke } from './types.ts';

// Line style lives in the model (the document stores it); the scene re-exports it.
export * from '../model/style.ts';

export function stroke(
  style: LineStyle,
  role: StrokeRole,
  cap: LineCap = 'round',
  dash?: readonly number[],
): Stroke {
  return dash
    ? { width: strokeWidth(style, role), cap, dash }
    : { width: strokeWidth(style, role), cap };
}

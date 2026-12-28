import type { SymbolDef } from '../model/symbol.ts';

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The rectangle of an IC body: a `rect`, or the thick lines around it with gaps under inversion
 * circles (the author, 2026-11-27). null — no thick body outline.
 */
export function bodyBox(s: Pick<SymbolDef, 'graphics'>): Box | null {
  const rect = s.graphics.find((g) => g.kind === 'rect' && g.role === 'thick');
  if (rect?.kind === 'rect') return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
  const pts = s.graphics.flatMap((g) =>
    g.kind === 'polyline' && g.role === 'thick' ? g.points : [],
  );
  if (pts.length === 0) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

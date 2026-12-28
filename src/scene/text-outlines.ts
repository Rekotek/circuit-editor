import { glyphPathData, type FontSet } from '../text/index.ts';
import type { Matrix } from '../units/index.ts';
import type { TextPrim } from './types.ts';

export interface GlyphOutline {
  readonly glyphId: number;
  /** Outline in font units, Y up. Empty for blank glyphs (space). */
  readonly d: string;
  /** Font units → page (hundredths of a mm, Y down): scale by size/unitsPerEm, flip Y, move to the pen. */
  readonly transform: Matrix;
}

/** Where each glyph of a text line lands on the page (ADR-006: screen text is drawn as outlines). */
export function textOutlines(fonts: FontSet, t: TextPrim): GlyphOutline[] {
  const face = fonts[t.font];
  const k = t.size / face.unitsPerEm;
  return t.line.glyphs.map((g) => ({
    glyphId: g.id,
    d: glyphPathData(face, g.id),
    transform: t.vertical
      ? // The baseline runs up the page, the glyph's "up" points left.
        { a: 0, b: -k, c: -k, d: 0, e: t.origin.x - g.dy, f: t.origin.y - g.x - g.dx }
      : { a: k, b: 0, c: 0, d: -k, e: t.origin.x + g.x + g.dx, f: t.origin.y - g.dy },
  }));
}

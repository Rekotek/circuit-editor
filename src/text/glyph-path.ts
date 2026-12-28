import type { FontFace } from './font.ts';
import { fontCache } from './font-cache.ts';

// Bounded by the font's glyph count.
const paths = fontCache<number, string>();

/**
 * SVG path data of a glyph outline in font units, Y up (as in the font).
 * Renderers scale by size/unitsPerEm and flip Y.
 */
export function glyphPathData(face: FontFace, glyphId: number): string {
  return paths(face, glyphId, () => face.fk.getGlyph(glyphId).path.toSVG());
}

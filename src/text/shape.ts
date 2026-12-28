import { fontCache } from './font-cache.ts';
import { layoutFeatures, type FontFace } from './font.ts';

/** One glyph of a shaped line. Lengths in hundredths of a millimetre (float), relative to the line origin. */
export interface PlacedGlyph {
  /** Glyph id in the original (not subset) font. */
  readonly id: number;
  /** Characters this glyph represents (one character: ligatures are off). */
  readonly text: string;
  /** Pen position before the glyph, including kerning of the previous pairs. */
  readonly x: number;
  /** Advance after kerning. */
  readonly advance: number;
  /** Advance without kerning (font default width). The PDF needs both. */
  readonly defaultAdvance: number;
  readonly dx: number;
  readonly dy: number;
}

export interface ShapedLine {
  readonly text: string;
  readonly glyphs: readonly PlacedGlyph[];
  /** Total advance width of the line, hundredths of a millimetre. */
  readonly width: number;
}

/** A shaped run in font units: independent of size, so one entry serves every size. */
interface Run {
  readonly glyphs: readonly PlacedGlyph[];
  readonly width: number;
}

// Line breaking shapes many candidate lines; keep the cache bounded.
const runs = fontCache<string, Run>(4000);

function shapeUnits(face: FontFace, text: string): Run {
  return runs(face, text, () => {
    const run = face.fk.layout(text, layoutFeatures());
    const glyphs: PlacedGlyph[] = [];
    let pen = 0;
    run.glyphs.forEach((g, i) => {
      const pos = run.positions[i];
      if (!pos) throw new Error('fontkit returned fewer positions than glyphs');
      const cps = (g as { codePoints?: number[] }).codePoints;
      glyphs.push({
        id: g.id,
        text: cps && cps.length > 0 ? String.fromCodePoint(...cps) : ([...text][i] ?? ''),
        x: pen,
        advance: pos.xAdvance,
        defaultAdvance: g.advanceWidth,
        dx: pos.xOffset,
        dy: pos.yOffset,
      });
      pen += pos.xAdvance;
    });
    return { glyphs, width: pen };
  });
}

/** Width of `text` at em size `size` (hundredths of a mm), without building the glyph list. */
export function lineWidth(face: FontFace, text: string, size: number): number {
  return (shapeUnits(face, text.normalize('NFC')).width * size) / face.unitsPerEm;
}

/**
 * Shape `text` with fontkit (kerning on, ligatures off) and scale to the em size `size`.
 * Text is normalised to NFC: decomposed input (e.g. "g" + U+0327 pasted from macOS file names)
 * becomes the precomposed letter, which the font draws in its proper Latvian form.
 */
export function shapeLine(face: FontFace, input: string, size: number): ShapedLine {
  const text = input.normalize('NFC');
  const run = shapeUnits(face, text);
  const k = size / face.unitsPerEm;
  return {
    text,
    width: run.width * k,
    glyphs: run.glyphs.map((g) => ({
      ...g,
      x: g.x * k,
      advance: g.advance * k,
      defaultAdvance: g.defaultAdvance * k,
      dx: g.dx * k,
      dy: g.dy * k,
    })),
  };
}

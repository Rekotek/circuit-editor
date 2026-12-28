import type { FontFace } from './font.ts';
import { lineWidth, shapeLine, type ShapedLine } from './shape.ts';

export type TextAlign = 'left' | 'center' | 'right';

export interface BlockOptions {
  /** Block width, hundredths of a mm. */
  readonly width: number;
  /** Em size, hundredths of a mm. */
  readonly size: number;
  /** Line pitch as a multiple of `size`. */
  readonly lineHeight: number;
  readonly align: TextAlign;
}

/** A laid-out line: shaped text plus its origin (baseline start), hundredths of a mm, relative to the block's top-left. */
export interface LaidOutLine extends ShapedLine {
  readonly x: number;
  readonly y: number;
}

export interface LaidOutBlock {
  readonly lines: readonly LaidOutLine[];
  /** Height of all line boxes. */
  readonly height: number;
  /** Lines wider than the block (only a single glyph that does not fit can cause this). */
  readonly overflow: boolean;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function splitGraphemes(s: string): string[] {
  return Array.from(graphemes.segment(s), (g) => g.segment);
}

/**
 * Greedy line breaking of one paragraph (no '\n').
 * Breaks at spaces; a word wider than the block is broken between characters.
 * Spaces separate words only: runs of spaces collapse to one, leading and trailing spaces are
 * dropped (as in HTML text). Labels (`layoutLabel`) keep their text exactly.
 * Widths are measured on the whole candidate line, so kerning across the line is included.
 */
export function breakParagraph(
  face: FontFace,
  paragraph: string,
  size: number,
  width: number,
): string[] {
  const words = paragraph.split(/ +/).filter((w) => w.length > 0);
  if (words.length === 0) return [''];
  const fits = (s: string): boolean => lineWidth(face, s, size) <= width;
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current !== '') lines.push(current);
    if (fits(word)) {
      current = word;
      continue;
    }
    // Long word: split by characters, at least one character per line.
    let piece = '';
    for (const ch of splitGraphemes(word)) {
      if (piece !== '' && !fits(piece + ch)) {
        lines.push(piece);
        piece = ch;
      } else {
        piece += ch;
      }
    }
    current = piece;
  }
  lines.push(current);
  return lines;
}

/** Distance from the top of a line box to the baseline (CSS half-leading model with hhea metrics). */
export function baselineOffset(face: FontFace, size: number, lineHeight: number): number {
  const k = size / face.unitsPerEm;
  const content = (face.ascent - face.descent) * k;
  return (lineHeight * size - content) / 2 + face.ascent * k;
}

export function layoutBlock(face: FontFace, text: string, opts: BlockOptions): LaidOutBlock {
  const pitch = opts.lineHeight * opts.size;
  const base = baselineOffset(face, opts.size, opts.lineHeight);
  const rows = text.split('\n').flatMap((p) => breakParagraph(face, p, opts.size, opts.width));
  let overflow = false;
  const lines = rows.map((row, i): LaidOutLine => {
    const shaped = shapeLine(face, row, opts.size);
    if (shaped.width > opts.width) overflow = true;
    const free = opts.width - shaped.width;
    const x = opts.align === 'center' ? free / 2 : opts.align === 'right' ? free : 0;
    return { ...shaped, x, y: base + i * pitch };
  });
  return { lines, height: rows.length * pitch, overflow };
}

/**
 * A single line anchored at a point (labels). `align` picks which end of the line sits on the anchor;
 * the anchor is on the baseline.
 */
export function layoutLabel(
  face: FontFace,
  text: string,
  size: number,
  align: TextAlign,
): LaidOutLine {
  const shaped = shapeLine(face, text, size);
  const x = align === 'left' ? 0 : align === 'center' ? -shaped.width / 2 : -shaped.width;
  return { ...shaped, x, y: 0 };
}

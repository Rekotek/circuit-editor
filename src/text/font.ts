import fontkit from '@pdf-lib/fontkit';
import type { Font as FontkitFont } from '@pdf-lib/fontkit';

export type FontId = 'regular' | 'bold' | 'italic' | 'boldItalic';

/** The face of a weight and a slant. */
export function fontId(bold: boolean, italic: boolean): FontId {
  if (bold) return italic ? 'boldItalic' : 'bold';
  return italic ? 'italic' : 'regular';
}

/** A parsed font plus the raw bytes (the PDF embeds the same bytes). */
export interface FontFace {
  readonly id: FontId;
  readonly bytes: Uint8Array;
  readonly fk: FontkitFont;
  readonly unitsPerEm: number;
  readonly ascent: number;
  readonly descent: number;
  /** Height of capital letters, font units. */
  readonly capHeight: number;
  readonly postscriptName: string;
}

export type FontSet = Readonly<Record<FontId, FontFace>>;

/**
 * OpenType features used everywhere (layout, PDF, screen).
 * Kerning on; ligatures off so that one character is one glyph: character-level
 * line breaking and the PDF TJ array then map 1:1 onto the text.
 * Returns a fresh object each call because fontkit mutates the object it is given.
 */
export function layoutFeatures(): Record<string, boolean> {
  return { liga: false, clig: false, dlig: false, kern: true };
}

export function createFontFace(id: FontId, bytes: Uint8Array): FontFace {
  const fk = fontkit.create(bytes);
  return {
    id,
    bytes,
    fk,
    unitsPerEm: fk.unitsPerEm,
    ascent: fk.ascent,
    descent: fk.descent,
    capHeight: fk.capHeight,
    postscriptName: fk.postscriptName ?? `ECDE-${id}`,
  };
}

/** Font file bytes by face. */
export type FontBytes = Readonly<Record<FontId, Uint8Array>>;

export function createFontSet(bytes: FontBytes): FontSet {
  return {
    regular: createFontFace('regular', bytes.regular),
    bold: createFontFace('bold', bytes.bold),
    italic: createFontFace('italic', bytes.italic),
    boldItalic: createFontFace('boldItalic', bytes.boldItalic),
  };
}

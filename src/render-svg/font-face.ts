import type { FontId } from '../scene/index.ts';

/**
 * Web-font setup for the comparison mode 'font' on /lab (ADR-006: rejected for the app,
 * kept to show the measurement). The chosen mode, glyph outlines, needs none of this.
 */

/** CSS font-family registered by `fontFaceCss`. */
export const SVG_FONT_FAMILY = 'ECDE Noto Sans';

export const FONT_WEIGHT: Readonly<Record<FontId, number>> = {
  regular: 400,
  bold: 700,
  italic: 400,
  boldItalic: 700,
};

export const FONT_STYLE: Readonly<Record<FontId, 'normal' | 'italic'>> = {
  regular: 'normal',
  bold: 'normal',
  italic: 'italic',
  boldItalic: 'italic',
};

export function fontFaceCss(urls: Readonly<Record<FontId, string>>): string {
  return (Object.keys(FONT_WEIGHT) as FontId[])
    .map(
      (id) =>
        `@font-face{font-family:'${SVG_FONT_FAMILY}';src:url('${urls[id]}') format('truetype');font-weight:${FONT_WEIGHT[id]};font-style:${FONT_STYLE[id]};font-display:block}`,
    )
    .join('\n');
}

/** CSS that makes browser text shaping match the layout features (kerning on, ligatures off). */
export const CSS_FONT_FEATURES = {
  fontKerning: 'normal',
  fontVariantLigatures: 'none',
  fontFeatureSettings: '"liga" 0, "clig" 0, "dlig" 0, "kern" 1',
} as const;

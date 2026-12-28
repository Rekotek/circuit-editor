import { hmmToMm } from '../units/index.ts';

/**
 * ADR-006 measurement in the browser: for every SVG <text> line compare what the browser
 * laid out with the shared layout module (carried on the element as data attributes). Results in mm.
 */
export interface LineMeasure {
  readonly text: string;
  readonly layoutMm: number;
  /** getComputedTextLength(): sum of advances as shaped by the browser. */
  readonly browserMm: number;
  readonly deltaMm: number;
  /** Largest per-glyph start position difference along the line. */
  readonly maxGlyphDeltaMm: number;
}

export interface MeasureReport {
  readonly userAgent: string;
  readonly lines: LineMeasure[];
  readonly maxDeltaMm: number;
  readonly maxGlyphDeltaMm: number;
}

export function measureSvgText(svg: SVGSVGElement): MeasureReport {
  const texts = Array.from(svg.querySelectorAll<SVGTextElement>('text[data-line-width]'));
  const lines = texts.map((el): LineMeasure => {
    const layout = Number(el.dataset.lineWidth);
    const expected = (el.dataset.glyphX ?? '').split(' ').filter(Boolean).map(Number);
    const browser = el.getComputedTextLength();
    const x0 = el.x.baseVal.getItem(0).value;
    // getStartPositionOfChar takes a UTF-16 index; the layout has one entry per glyph = code point.
    let maxGlyph = 0;
    let offset = 0;
    const codePoints = Array.from(el.textContent ?? '');
    const n = Math.min(codePoints.length, expected.length);
    for (let i = 0; i < n; i++) {
      const pos = el.getStartPositionOfChar(offset).x - x0;
      maxGlyph = Math.max(maxGlyph, Math.abs(pos - (expected[i] ?? 0)));
      offset += codePoints[i]?.length ?? 1;
    }
    return {
      text: el.textContent ?? '',
      layoutMm: hmmToMm(layout),
      browserMm: hmmToMm(browser),
      deltaMm: hmmToMm(browser - layout),
      maxGlyphDeltaMm: hmmToMm(maxGlyph),
    };
  });
  return {
    userAgent: navigator.userAgent,
    lines,
    maxDeltaMm: Math.max(0, ...lines.map((l) => Math.abs(l.deltaMm))),
    maxGlyphDeltaMm: Math.max(0, ...lines.map((l) => l.maxGlyphDeltaMm)),
  };
}

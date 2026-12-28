import type { SymbolText } from '../model/symbol.ts';
import { layoutLabel, lineWidth, type FontSet } from '../text/index.ts';
import { apply, applyLinear, type Matrix, type Point } from '../units/index.ts';
import type { LinePrim, Prim, TextPrim } from './types.ts';

/** Pin numbers are set smaller than pin names. */
export const SMALL_TEXT_SCALE = 0.8;
/** Bar over an inverted name: gap above the capitals and thickness, as parts of the em size. */
const BAR_GAP = 0.14;
const BAR_WIDTH = 0.06;

const SIDE: Record<SymbolText['side'], Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  center: { x: 0, y: 0 },
};

export interface BarredText {
  /** The text as drawn, without the `~` marks. */
  readonly text: string;
  /** Character ranges [from, to) of `text` that carry a bar. */
  readonly bars: readonly (readonly [number, number])[];
}

/** `~` before a word puts a bar over that word; a word ends at a space or a slash. */
export function parseBars(raw: string): BarredText {
  let text = '';
  const bars: [number, number][] = [];
  let open: number | null = null;
  for (const ch of raw) {
    if (ch === '~' && open === null) {
      open = text.length;
      continue;
    }
    if (open !== null && (ch === ' ' || ch === '/')) {
      if (text.length > open) bars.push([open, text.length]);
      open = null;
    }
    text += ch;
  }
  if (open !== null && text.length > open) bars.push([open, text.length]);
  return { text, bars };
}

/**
 * Fixed text of a symbol after the part's transform. The anchor moves with the part; the text is
 * never mirrored or upside down. Running sideways it is left- or right-aligned at the anchor and
 * centred on it vertically; running up or down it is either turned (bottom to top) or, when the
 * definition does not allow turning, kept horizontal and centred above or below the anchor.
 */
export function symbolText(fonts: FontSet, g: SymbolText, m: Matrix, labelSize: number): Prim[] {
  const face = fonts.regular;
  const size = g.small ? Math.round(labelSize * SMALL_TEXT_SCALE) : labelSize;
  const cap = (face.capHeight / face.unitsPerEm) * size;
  const at = apply(m, g.at);
  const dir = applyLinear(m, SIDE[g.side]);
  const { text, bars } = parseBars(g.text);
  const width = lineWidth(face, text, size);
  const vertical = dir.y !== 0 && g.turns;

  // Start of the baseline, measured along the reading direction from the anchor.
  let along: number;
  // Offset of the baseline from the anchor across the reading direction (towards the text's bottom).
  let across: number;
  if (vertical) {
    // Reading goes up the page: text running down from the anchor ends at the anchor.
    along = dir.y > 0 ? -width : 0;
    across = cap / 2;
  } else if (dir.x !== 0) {
    along = dir.x > 0 ? 0 : -width;
    across = cap / 2;
  } else {
    along = -width / 2;
    across = dir.y < 0 ? 0 : dir.y > 0 ? cap : cap / 2;
  }
  // Reading direction u and the direction to the text's bottom v, on the sheet.
  const [u, v]: [Point, Point] = vertical
    ? [
        { x: 0, y: -1 },
        { x: 1, y: 0 },
      ]
    : [
        { x: 1, y: 0 },
        { x: 0, y: 1 },
      ];
  const place = (a: number, b: number): Point => ({
    x: at.x + u.x * a + v.x * b,
    y: at.y + u.y * a + v.y * b,
  });
  const prim: TextPrim = {
    kind: 'text',
    origin: place(along, across),
    font: 'regular',
    size,
    line: layoutLabel(face, text, size, 'left'),
    ...(vertical ? { vertical: true as const } : {}),
  };
  const out: Prim[] = [prim];
  for (const [from, to] of bars) {
    const x0 = lineWidth(face, text.slice(0, from), size);
    const x1 = lineWidth(face, text.slice(0, to), size);
    const lift = across - cap - BAR_GAP * size;
    const bar: LinePrim = {
      kind: 'line',
      from: place(along + x0, lift),
      to: place(along + x1, lift),
      // Part of the lettering: follows the text size, not the line base.
      stroke: { width: BAR_WIDTH * size, cap: 'butt' },
    };
    out.push(bar);
  }
  return out;
}

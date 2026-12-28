import { pageSize, type PageSize } from '../model/page.ts';
import { translate, type Matrix } from '../units/index.ts';
import type { Scene } from './types.ts';

export * from '../model/page.ts';

/** Gap before the first copy in "two copies of A5 on A4" (SPEC §4): 0.5 mm. */
const TWO_UP_MARGIN = 50;
/** Cut mark (ADR-026): a dashed hairline, light gray — seen when cutting, hardly seen after. */
export const CUT_MARK_WIDTH = 10;
export const CUT_MARK_GRAY = 0.75;
export const CUT_MARK_DASH = [200, 200] as const;

export interface TwoUpLayout {
  readonly sheet: PageSize;
  /** Card → sheet transforms of the two copies (hundredths of a mm, Y down). */
  readonly copies: readonly [Matrix, Matrix];
  /** The sheet's own drawing: the cut mark between the copies. */
  readonly marks: Scene;
}

/**
 * SPEC §4, ADR-026: landscape A5 → portrait A4, copies one under the other at y = 0.5 and
 * 148.5 mm; the lower one is turned 180° in its slot, so both bottoms meet at the cut.
 * Portrait A5 → landscape A4, side by side at x = 0.5 and 148.5 mm, both upright.
 * Cut mark at 148.5 mm.
 */
export function twoUpLayout(card: PageSize, cutMark = true): TwoUpLayout {
  const landscape = card.width > card.height;
  const a5 = pageSize('A5', landscape ? 'landscape' : 'portrait');
  if (card.width !== a5.width || card.height !== a5.height) {
    throw new Error('Two-up mode needs an A5 card');
  }
  const sheet = pageSize('A4', landscape ? 'portrait' : 'landscape');
  const cut = TWO_UP_MARGIN + (landscape ? card.height : card.width);
  const copies: [Matrix, Matrix] = landscape
    ? [
        translate(0, TWO_UP_MARGIN),
        // Half a turn about the slot's centre: card (x, y) → (W − x, cut + H − y).
        { a: -1, b: 0, c: 0, d: -1, e: card.width, f: cut + card.height },
      ]
    : [translate(TWO_UP_MARGIN, 0), translate(cut, 0)];
  const [from, to] = landscape
    ? [
        { x: 0, y: cut },
        { x: sheet.width, y: cut },
      ]
    : [
        { x: cut, y: 0 },
        { x: cut, y: sheet.height },
      ];
  const mark = {
    kind: 'line' as const,
    from,
    to,
    stroke: {
      width: CUT_MARK_WIDTH,
      cap: 'butt' as const,
      dash: CUT_MARK_DASH,
      gray: CUT_MARK_GRAY,
    },
  };
  return { sheet, copies, marks: { ...sheet, items: cutMark ? [mark] : [] } };
}

/**
 * The "two copies" sheet as one scene, for the on-screen preview only: the PDF draws the card
 * once as a Form XObject and places it twice (twoUpPdf); here the same card goes in two groups.
 */
export function twoUpPreviewScene(card: Scene, cutMark = true): Scene {
  const layout = twoUpLayout(card, cutMark);
  return {
    ...layout.sheet,
    items: [
      ...layout.copies.map((transform) => ({
        kind: 'group' as const,
        transform,
        children: card.items,
      })),
      ...layout.marks.items,
    ],
  };
}

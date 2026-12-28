import { layoutLabel, type FontSet, type TextAlign } from '../text/index.ts';
import { apply, applyLinear, invert, type Matrix, type Point } from '../units/index.ts';
import { label } from './build.ts';
import type { TextPrim } from './types.ts';

/**
 * Place a part label after the part's transform (SPEC §2.3): the anchor moves with the part,
 * the text itself is never rotated or mirrored. The side of the anchor relative to the part
 * centre (after the transform) picks the alignment:
 *   above → centred, baseline on the anchor;   below → centred, cap top on the anchor;
 *   right → left-aligned, centred vertically;  left  → right-aligned, centred vertically.
 */
export function placeLabel(
  fonts: FontSet,
  text: string,
  partTransform: Matrix,
  anchorLocal: Point,
  size: number,
  /** Offset set by dragging the label, in the part's own frame: moves the anchor, not the side. */
  offsetLocal: Point = { x: 0, y: 0 },
): TextPrim {
  const face = fonts.regular;
  // Cap height sits a label below or beside its anchor.
  const cap = (face.capHeight / face.unitsPerEm) * size;
  const at = apply(partTransform, {
    x: anchorLocal.x + offsetLocal.x,
    y: anchorLocal.y + offsetLocal.y,
  });
  // The anchor's side picks the alignment; a drag only moves the text (it never jumps).
  const dir = applyLinear(partTransform, anchorLocal);
  let align: TextAlign;
  let y: number;
  if (Math.abs(dir.y) >= Math.abs(dir.x)) {
    align = 'center';
    y = dir.y < 0 ? at.y : at.y + cap;
  } else {
    align = dir.x > 0 ? 'left' : 'right';
    y = at.y + cap / 2;
  }
  return label(fonts, 'regular', text, { x: at.x, y }, size, align);
}

/**
 * A label written inside a body along the symbol's Y axis (`labels.valueInside`), centred on its
 * anchor: it reads up the page when that axis ends up vertical, left to right otherwise.
 */
export function placeAlongY(
  fonts: FontSet,
  text: string,
  partTransform: Matrix,
  anchorLocal: Point,
  size: number,
  offsetLocal: Point = { x: 0, y: 0 },
): TextPrim {
  const face = fonts.regular;
  const cap = (face.capHeight / face.unitsPerEm) * size;
  const at = apply(partTransform, {
    x: anchorLocal.x + offsetLocal.x,
    y: anchorLocal.y + offsetLocal.y,
  });
  if (applyLinear(partTransform, { x: 0, y: 1 }).y === 0)
    return label(fonts, 'regular', text, { x: at.x, y: at.y + cap / 2 }, size, 'center');
  // Reading up the page (as the vertical pin names, ADR-016): the baseline is right of the
  // anchor, the text centred on it.
  const line = layoutLabel(face, text, size, 'left');
  return {
    kind: 'text',
    origin: { x: at.x + cap / 2, y: at.y + line.width / 2 },
    font: 'regular',
    size,
    line,
    vertical: true,
  };
}

/** Line distance of the stacked labels, from the centre line, as a share of the label size. */
const STACK = 0.65;

/**
 * Where the designator and the value stand (in the part's own frame). When the part is turned so
 * that they end up on opposite sides of it (R1 on the right, 220 on the left of an upright
 * resistor), both go to the designator's side, the value under the designator, as schematics
 * are written (the author, 2026-11-23). Otherwise — the symbol's own anchors.
 */
export function labelAnchors(
  labels: { designator: Point | null; value: Point | null; valueInside?: boolean },
  partTransform: Matrix,
  size: number,
  both: boolean,
): { designator: Point | null; value: Point | null } {
  const d = labels.designator;
  const v = labels.value;
  const own = { designator: d, value: v };
  if (!both || !d || !v || labels.valueInside === true) return own;
  const ds = applyLinear(partTransform, d);
  const vs = applyLinear(partTransform, v);
  const side = (p: Point): number => (Math.abs(p.x) > Math.abs(p.y) ? Math.sign(p.x) : 0);
  if (side(ds) === 0 || side(vs) === 0 || side(ds) === side(vs)) return own;
  const back = invert(partTransform);
  const gap = Math.round(STACK * size);
  return {
    designator: applyLinear(back, { x: ds.x, y: -gap }),
    value: applyLinear(back, { x: ds.x, y: gap }),
  };
}

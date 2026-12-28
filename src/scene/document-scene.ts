import { bomLines, type BomLine } from '../model/bom.ts';
import { DOC_STRINGS } from '../model/doc-strings.ts';
import type { Doc, Part, WireEnd } from '../model/document.ts';
import { endPosition, isPinJoint, partTransform, symbolOf, wirePoints } from '../model/geometry.ts';
import { pageSize } from '../model/page.ts';
import type { Box } from '../model/geometry.ts';
import type { SymbolGraphic } from '../model/symbol.ts';
import type { FontSet } from '../text/index.ts';
import { fontId, layoutBlock, type BlockOptions, type FontId } from '../text/index.ts';
import { apply } from '../units/index.ts';
import { circle, junction, label, line, polyline, rect } from './build.ts';
import { labelAnchors, placeAlongY, placeLabel } from './label-placement.ts';
import { symbolText } from './symbol-text.ts';
import { stroke, type LineStyle } from './style.ts';
import type { Prim, Scene, TextPrim } from './types.ts';

/** Line pitch of teaching text, as a multiple of the em size. */
export const TEXT_LINE_HEIGHT = 1.3;
/** The title is set larger than the teaching text. */
export const TITLE_SCALE = 1.4;

export interface SceneOptions {
  /** "For the pupil" (SPEC §3, ADR-014): values are not printed, the list gets lines to fill in. */
  readonly student?: boolean;
}

export interface LabelBox {
  readonly part: string;
  readonly which: 'designator' | 'value';
  readonly box: Box;
}

/** The scene plus what the editor needs to know about laid-out text (hit boxes, overflow). */
export interface DocumentLayout {
  readonly scene: Scene;
  readonly labels: readonly LabelBox[];
  /** Text blocks whose text does not fit the block. */
  readonly overflowing: readonly string[];
  /** Each text block's frame grown down to its last laid-out line: what the pointer grabs. */
  readonly texts: readonly { readonly id: string; readonly box: Box }[];
  /** Box of the parts list, or null when it is hidden. */
  readonly bom: Box | null;
  /** Box of the title and subtitle. */
  readonly title: Box;
}

function graphicPrim(style: LineStyle, g: Exclude<SymbolGraphic, { kind: 'sign' | 'text' }>): Prim {
  switch (g.kind) {
    case 'line':
      return g.dash
        ? { kind: 'line', from: g.from, to: g.to, stroke: stroke(style, g.role, 'butt', g.dash) }
        : line(style, g.role, g.from, g.to);
    case 'polyline':
      return g.dash
        ? {
            ...polyline(style, g.role, g.points, g.closed),
            stroke: stroke(style, g.role, 'butt', g.dash),
          }
        : polyline(style, g.role, g.points, g.closed);
    case 'circle':
      return g.fill
        ? { ...circle(style, g.role, g.center, g.r), fill: true }
        : circle(style, g.role, g.center, g.r);
    case 'rect':
      return rect(style, g.role, g.x, g.y, g.w, g.h);
  }
}

function textBox(fonts: FontSet, t: TextPrim): Box {
  const face = fonts[t.font];
  const k = t.size / face.unitsPerEm;
  // Vertical text reads up the page from its origin; its top is to the left of the baseline.
  if (t.vertical)
    return {
      x0: t.origin.x - face.capHeight * k,
      y0: t.origin.y - t.line.width,
      x1: t.origin.x - face.descent * k,
      y1: t.origin.y,
    };
  return {
    x0: t.origin.x,
    y0: t.origin.y - face.capHeight * k,
    x1: t.origin.x + t.line.width,
    y1: t.origin.y - face.descent * k,
  };
}

function partPrims(
  doc: Doc,
  part: Part,
  fonts: FontSet,
  opts: SceneOptions,
  boxes: LabelBox[],
): Prim[] {
  const sym = symbolOf(doc, part);
  const m = partTransform(part);
  const size = doc.text.labelSize;
  const shapes: Prim[] = [];
  const upright: Prim[] = [];
  const face = fonts.regular;
  const cap = (face.capHeight / face.unitsPerEm) * size;
  for (const g of sym.graphics) {
    if (g.kind === 'sign') {
      // The anchor turns with the part; the sign itself stays upright, centred on it.
      const at = apply(m, g.at);
      upright.push(label(fonts, 'regular', g.text, { x: at.x, y: at.y + cap / 2 }, size, 'center'));
    } else if (g.kind === 'text') {
      upright.push(...symbolText(fonts, g, m, size));
    } else {
      shapes.push(graphicPrim(doc.style, g));
    }
  }
  // A net label's text is the net name, not a value: the pupil's variant keeps it.
  // The marking of an IC or a module is not a value to work out either.
  const showValue = !opts.student || sym.netFromValue || sym.valueIsMarking;
  const anchors = labelAnchors(
    sym.labels,
    m,
    size,
    part.designator !== null && showValue && part.value !== '',
  );
  const put = (which: 'designator' | 'value', text: string): void => {
    const anchor = anchors[which];
    if (!anchor || text === '') return;
    const prim =
      which === 'value' && sym.labels.valueInside === true
        ? placeAlongY(fonts, text, m, anchor, size, part.labels[which])
        : placeLabel(fonts, text, m, anchor, size, part.labels[which]);
    upright.push(prim);
    boxes.push({ part: part.id, which, box: textBox(fonts, prim) });
  };
  if (part.designator !== null) put('designator', part.designator);
  if (showValue) put('value', part.value);
  return [{ kind: 'group', transform: m, children: shapes }, ...upright];
}

/** A text block laid out once: its lines as primitives, its height and whether a line overflows. */
function block(
  fonts: FontSet,
  font: FontId,
  text: string,
  at: { x: number; y: number },
  opts: BlockOptions,
): { prims: TextPrim[]; height: number; overflow: boolean } {
  const laid = layoutBlock(fonts[font], text, opts);
  const prims = laid.lines.map((l): TextPrim => ({
    kind: 'text',
    origin: { x: at.x + l.x, y: at.y + l.y },
    font,
    size: opts.size,
    line: l,
  }));
  return { prims, height: laid.height, overflow: laid.overflow };
}

function titlePrims(doc: Doc, fonts: FontSet): { prims: Prim[]; box: Box } {
  const page = pageSize(doc.page.format, doc.page.orientation);
  const m = doc.page.margin;
  const width = Math.max(page.width - 2 * m, 1000);
  const prims: Prim[] = [];
  let y = m;
  const put = (font: 'regular' | 'bold', text: string, size: number): void => {
    if (text === '') return;
    const opts = { width, size, lineHeight: 1.2, align: 'center' as const };
    const b = block(fonts, font, text, { x: m, y }, opts);
    prims.push(...b.prims);
    y += b.height;
  };
  put('bold', doc.title, Math.round(doc.text.textSize * TITLE_SCALE));
  put('regular', doc.subtitle, doc.text.textSize);
  return { prims, box: { x0: m, y0: m, x1: m + width, y1: y } };
}

/** Is the part's value its marking (an IC, a module)? The pupil's variant prints it. */
function isMarking(doc: Doc, partId: string): boolean {
  const part = doc.parts.find((p) => p.id === partId);
  return part !== undefined && symbolOf(doc, part).valueIsMarking;
}

function bomPrims(
  doc: Doc,
  fonts: FontSet,
  opts: SceneOptions,
): { prims: Prim[]; box: Box } | null {
  const bom = doc.bom;
  if (!bom.visible) return null;
  const size = doc.text.textSize;
  const rows = { width: bom.w, size, lineHeight: TEXT_LINE_HEIGHT, align: 'left' as const };
  const prims: Prim[] = [];
  let y = bom.y;
  const put = (font: 'regular' | 'bold', text: string): TextPrim[] => {
    const b = block(fonts, font, text, { x: bom.x, y }, rows);
    prims.push(...b.prims);
    y += b.height;
    return b.prims;
  };
  put('bold', DOC_STRINGS[doc.lang].bomTitle);
  const rowText = (l: BomLine): string => {
    const [name, value] = [l.name.trim(), l.value.trim()];
    return value === '' ? name : name === '' ? value : `${name} — ${value}`;
  };
  for (const l of bomLines(doc)) {
    // A manual row that is still empty takes no space on the card.
    if (rowText(l) === '') continue;
    // Pupil's variant: a line to fill in instead of the value of a part.
    if (opts.student && l.part !== null && l.value !== '' && !isMarking(doc, l.part)) {
      const last = put('regular', `${l.name} —`).at(-1);
      if (last) {
        const from = Math.min(last.origin.x + last.line.width + size * 0.3, bom.x + bom.w - 1000);
        prims.push({
          kind: 'line',
          from: { x: from, y: last.origin.y },
          to: { x: Math.max(bom.x + bom.w, from + 1000), y: last.origin.y },
          stroke: stroke(doc.style, 'thin', 'butt'),
        });
      }
    } else {
      put('regular', rowText(l));
    }
  }
  return { prims, box: { x0: bom.x, y0: bom.y, x1: bom.x + bom.w, y1: y } };
}

/**
 * Document → scene (ADR-005) with the text measurements the editor needs. Nothing of the editor
 * (grid, margins, highlights) and nothing of the viewport — the same scene goes to screen and PDF.
 */
export function layoutDocument(doc: Doc, fonts: FontSet, opts: SceneOptions = {}): DocumentLayout {
  const style = doc.style;
  const items: Prim[] = [];
  const labels: LabelBox[] = [];
  // A pin-to-pin joint draws nothing: the leads already touch (ADR-022).
  for (const w of doc.wires)
    if (!isPinJoint(doc, w)) items.push(polyline(style, 'wire', wirePoints(doc, w)));
  for (const p of doc.parts) items.push(...partPrims(doc, p, fonts, opts, labels));
  const degree = new Map<string, number>();
  for (const w of doc.wires) {
    for (const e of [w.a, w.b])
      if (e.kind === 'node') degree.set(e.node, (degree.get(e.node) ?? 0) + 1);
  }
  for (const n of doc.nodes) if ((degree.get(n.id) ?? 0) >= 3) items.push(junction(style, n.at));
  // A pin with two or more wires is a branch point too (its lead + the wires ≥ 3 conductors).
  const onPin = new Map<string, WireEnd & { kind: 'pin' }>();
  const pinCount = new Map<string, number>();
  for (const w of doc.wires) {
    for (const e of [w.a, w.b]) {
      if (e.kind !== 'pin') continue;
      const k = `${e.part}:${e.pin}`;
      onPin.set(k, e);
      pinCount.set(k, (pinCount.get(k) ?? 0) + 1);
    }
  }
  for (const [k, e] of onPin)
    if ((pinCount.get(k) ?? 0) >= 2) items.push(junction(style, endPosition(doc, e)));

  const title = titlePrims(doc, fonts);
  items.push(...title.prims);
  const overflowing: string[] = [];
  const texts: { id: string; box: Box }[] = [];
  for (const t of doc.texts) {
    const b = block(fonts, fontId(t.bold, t.italic), t.text, t, {
      width: t.w,
      size: doc.text.textSize,
      lineHeight: TEXT_LINE_HEIGHT,
      align: t.align,
    });
    items.push(...b.prims);
    if (b.overflow || b.height > t.h) overflowing.push(t.id);
    texts.push({
      id: t.id,
      box: { x0: t.x, y0: t.y, x1: t.x + t.w, y1: t.y + Math.max(t.h, b.height) },
    });
  }
  const bom = bomPrims(doc, fonts, opts);
  if (bom) items.push(...bom.prims);
  return {
    scene: { ...pageSize(doc.page.format, doc.page.orientation), items },
    labels,
    overflowing,
    texts,
    bom: bom?.box ?? null,
    title: title.box,
  };
}

export function documentScene(doc: Doc, fonts: FontSet, opts: SceneOptions = {}): Scene {
  return layoutDocument(doc, fonts, opts).scene;
}

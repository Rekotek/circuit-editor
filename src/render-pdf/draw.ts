import {
  appendBezierCurve,
  beginText,
  closePath,
  concatTransformationMatrix,
  endText,
  fill,
  LineCapStyle,
  LineJoinStyle,
  lineTo,
  moveTo,
  PDFHexString,
  type PDFName,
  PDFNumber,
  PDFOperator,
  PDFOperatorNames,
  popGraphicsState,
  pushGraphicsState,
  setDashPattern,
  setFillingGrayscaleColor,
  setFontAndSize,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingGrayscaleColor,
  setTextMatrix,
  setTextRise,
  stroke,
  type PDFContext,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import {
  PT_PER_HMM,
  type FontId,
  type Prim,
  type Scene,
  type Stroke,
  type TextPrim,
} from '../scene/index.ts';

/** Bézier circle approximation constant. */
const KAPPA = 0.5522847498307936;

const CAP: Record<Stroke['cap'], LineCapStyle> = {
  butt: LineCapStyle.Butt,
  round: LineCapStyle.Round,
  square: LineCapStyle.Projecting,
};

export interface PdfFonts {
  /** Embedded font and its resource key on the target page. */
  readonly get: (id: FontId) => { font: PDFFont; key: PDFName };
}

/**
 * Page matrix "hundredths of a mm → points, Y down":
 *   x_pt = k·x,  y_pt = H_pt − k·y,  k = 72 / 25.4 / 100.
 */
export function pageMatrix(heightHmm: number): [number, number, number, number, number, number] {
  return [PT_PER_HMM, 0, 0, -PT_PER_HMM, 0, heightHmm * PT_PER_HMM];
}

function strokeOps(s: Stroke): PDFOperator[] {
  return [
    setLineWidth(s.width),
    setLineCap(CAP[s.cap]),
    setLineJoin(LineJoinStyle.Round),
    setDashPattern(s.dash ? [...s.dash] : [], 0),
    // Set on every stroke, so a gray stroke never leaks into the next one.
    setStrokingGrayscaleColor(s.gray ?? 0),
  ];
}

function circlePath(cx: number, cy: number, r: number): PDFOperator[] {
  const k = r * KAPPA;
  return [
    moveTo(cx + r, cy),
    appendBezierCurve(cx + r, cy + k, cx + k, cy + r, cx, cy + r),
    appendBezierCurve(cx - k, cy + r, cx - r, cy + k, cx - r, cy),
    appendBezierCurve(cx - r, cy - k, cx - k, cy - r, cx, cy - r),
    appendBezierCurve(cx + k, cy - r, cx + r, cy - k, cx + r, cy),
    closePath(),
  ];
}

/**
 * Text: the page matrix flips Y, so the text matrix flips it back (d = −1) — glyphs stay upright.
 * Font size is in hundredths of a mm because user space is. Kerning and mark offsets go into the
 * TJ array: after each glyph the pen moves by its default width; a number corrects it to the
 * laid-out position. Vertical offsets (marks such as a combining cedilla) use the text rise (Ts):
 * glyphs with the same offset share one TJ.
 */
function textOps(context: PDFContext, t: TextPrim, fonts: PdfFonts): PDFOperator[] {
  const { font, key } = fonts.get(t.font);
  if (t.line.glyphs.length === 0) return [];
  const hex = font.encodeText(t.line.text).toString().slice(1, -1);
  if (hex.length !== t.line.glyphs.length * 4) {
    throw new Error(`PDF glyph count differs from layout for "${t.line.text}"`);
  }
  const ops: PDFOperator[] = [
    beginText(),
    setFontAndSize(key, t.size),
    t.vertical
      ? setTextMatrix(0, -1, -1, 0, t.origin.x, t.origin.y)
      : setTextMatrix(1, 0, 0, -1, t.origin.x, t.origin.y),
  ];
  // A TJ number n moves the pen by −n/1000 em: n = (default − laid-out) position, in 1/1000 em.
  let tj: (PDFHexString | PDFNumber)[] = [];
  let run = '';
  let shift = 0; // laid-out pen minus default pen, in text space units
  let rise = 0;
  const flushRun = (): void => {
    if (run) tj.push(PDFHexString.of(run));
    run = '';
  };
  const flushTj = (): void => {
    flushRun();
    if (tj.length > 0)
      ops.push(PDFOperator.of(PDFOperatorNames.ShowTextAdjusted, [context.obj(tj)]));
    tj = [];
  };
  t.line.glyphs.forEach((g, i) => {
    if (g.dy !== rise) {
      // Text space Y points up the page (d = −1 above), like the font's yOffset.
      flushTj();
      rise = g.dy;
      ops.push(setTextRise(round6(rise)));
    }
    const adjust = round6((-(g.dx - shift) / t.size) * 1000);
    if (adjust !== 0) {
      flushRun();
      tj.push(PDFNumber.of(adjust));
    }
    run += hex.slice(i * 4, i * 4 + 4);
    // After drawing, the PDF pen sits at x + dx + defaultAdvance; the layout wants x + advance.
    shift = g.dx + g.defaultAdvance - g.advance;
  });
  flushTj();
  // Ts is part of the graphics state and outlives ET: leave it at zero for the next line.
  if (rise !== 0) ops.push(setTextRise(0));
  ops.push(endText());
  return ops;
}

function round6(v: number): number {
  return Math.round(v * 1e6) / 1e6 + 0;
}

/** Fill and/or stroke one closed path. */
function paint(path: PDFOperator[], filled: boolean, s: Stroke | undefined): PDFOperator[] {
  return [...(filled ? [...path, fill()] : []), ...(s ? [...strokeOps(s), ...path, stroke()] : [])];
}

function primOps(context: PDFContext, p: Prim, fonts: PdfFonts): PDFOperator[] {
  switch (p.kind) {
    case 'line':
      return [...strokeOps(p.stroke), moveTo(p.from.x, p.from.y), lineTo(p.to.x, p.to.y), stroke()];
    case 'polyline': {
      const [first, ...rest] = p.points;
      if (!first) return [];
      return [
        ...strokeOps(p.stroke),
        moveTo(first.x, first.y),
        ...rest.map((q) => lineTo(q.x, q.y)),
        ...(p.closed ? [closePath()] : []),
        stroke(),
      ];
    }
    case 'circle':
      return paint(circlePath(p.center.x, p.center.y, p.r), p.fill, p.stroke);
    case 'rect': {
      const path = [
        moveTo(p.x, p.y),
        lineTo(p.x + p.w, p.y),
        lineTo(p.x + p.w, p.y + p.h),
        lineTo(p.x, p.y + p.h),
        closePath(),
      ];
      return paint(path, p.fill, p.stroke);
    }
    case 'text':
      return textOps(context, p, fonts);
    case 'group': {
      const m = p.transform;
      return [
        pushGraphicsState(),
        concatTransformationMatrix(m.a, m.b, m.c, m.d, m.e, m.f),
        ...p.children.flatMap((c) => primOps(context, c, fonts)),
        popGraphicsState(),
      ];
    }
  }
}

/** Draw a scene onto a page whose MediaBox has the scene's size. Black on white. */
export function drawScene(page: PDFPage, scene: Scene, fonts: PdfFonts): void {
  const context = page.doc.context;
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(...pageMatrix(scene.height)),
    setStrokingGrayscaleColor(0),
    setFillingGrayscaleColor(0),
  );
  // One push per primitive: a single spread of every operator can hit the engine's argument limit.
  for (const p of scene.items) page.pushOperators(...primOps(context, p, fonts));
  page.pushOperators(popGraphicsState());
}

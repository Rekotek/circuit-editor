/**
 * Reads a PDF with pdfjs-dist (tests only) and replays the operator list with a CTM stack,
 * so geometry can be checked in page millimetres.
 */
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { compose, IDENTITY, apply, type Matrix, type Point } from '../units/index.ts';
import { ptToMm } from '../units/index.ts';

/** pdfjs path ops (DrawOPS, not exported): moveTo, lineTo, curveTo, quadraticCurveTo, closePath → points taken. */
const PATH_POINTS: Record<number, number> = { 0: 1, 1: 1, 2: 3, 3: 2, 4: 0 };

/** Noto Sans draws µ (U+00B5) and μ (U+03BC) with one glyph; pdfjs reads back μ. Use the layout's µ. */
const normaliseText = (s: string): string => s.replaceAll('\u03bc', '\u00b5');

export interface DrawnPath {
  /** Points in page millimetres, Y down from the top-left corner (same convention as the model). */
  readonly points: Point[];
  /** Points in user space as written in the content stream (before the CTM). */
  readonly rawPoints: Point[];
  /** pdfjs painting op: OPS.stroke, OPS.fill, … */
  readonly paint: number;
  /** Effective stroke width in mm (line width × CTM scale). */
  readonly strokeWidthMm: number;
  /** Index of the Form XObject this path was drawn in (0 = page content, n = n-th form drawn). */
  readonly form: number;
  /** Stroke gray level, 0 = black … 1 = white (from the RGB pdfjs reports). */
  readonly strokeGray: number;
  readonly dashed: boolean;
}

export interface DrawnText {
  readonly str: string;
  /** Baseline origin, page mm, Y down. */
  readonly origin: Point;
  readonly widthMm: number;
  /** The run goes up the page (a pin name of a turned IC). */
  readonly vertical: boolean;
  /** PostScript name of the embedded font (NotoSans-Italic, …). */
  readonly font: string;
}

export interface PageInfo {
  readonly widthMm: number;
  readonly heightMm: number;
  readonly paths: DrawnPath[];
  readonly texts: DrawnText[];
  readonly lineWidths: number[];
  /** Text rise values (Ts) in content-stream order, user units. */
  readonly textRises: number[];
}

function toMatrix(a: ArrayLike<number>): Matrix {
  return { a: a[0]!, b: a[1]!, c: a[2]!, d: a[3]!, e: a[4]!, f: a[5]! };
}

function scaleOf(m: Matrix): number {
  return Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
}

/** pdfjs reports colours as "#rrggbb" or as [r, g, b] (0…255); gray = the red channel / 255. */
function grayOf(args: unknown[]): number {
  const [first] = args;
  if (typeof first === 'string') return parseInt(first.slice(1, 3), 16) / 255;
  return (first as number) / 255;
}

export async function inspectPdf(bytes: Uint8Array): Promise<PageInfo[]> {
  const task = getDocument({ data: bytes.slice(), verbosity: 0, fontExtraProperties: true });
  const doc = await task.promise;
  const pages: PageInfo[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const [x0, y0, x1, y1] = page.view as [number, number, number, number];
    const heightPt = y1 - y0;
    // Page pt (Y up) → page mm (Y down).
    const toPageMm = (p: Point): Point => ({
      x: ptToMm(p.x - x0),
      y: ptToMm(heightPt - (p.y - y0)),
    });

    const ops = await page.getOperatorList();
    let ctm: Matrix = IDENTITY;
    let lineWidth = 1;
    let strokeGray = 0;
    let dashed = false;
    type Gs = { ctm: Matrix; lineWidth: number; strokeGray: number; dashed: boolean };
    const stack: Gs[] = [];
    const state = (): Gs => ({ ctm, lineWidth, strokeGray, dashed });
    let formCounter = 0;
    const formStack: number[] = [0];
    const paths: DrawnPath[] = [];
    const lineWidths: number[] = [];
    const textRises: number[] = [];
    const restore = (): void => {
      const s = stack.pop();
      if (s) ({ ctm, lineWidth, strokeGray, dashed } = s);
    };

    ops.fnArray.forEach((fn, i) => {
      const args = ops.argsArray[i] as unknown[];
      switch (fn) {
        case OPS.save:
          stack.push(state());
          break;
        case OPS.restore:
          restore();
          break;
        case OPS.transform:
          ctm = compose(toMatrix(args as number[]), ctm);
          break;
        case OPS.paintFormXObjectBegin:
          stack.push(state());
          ctm = compose(toMatrix(args[0] as number[]), ctm);
          formStack.push(++formCounter);
          break;
        case OPS.paintFormXObjectEnd:
          formStack.pop();
          restore();
          break;
        case OPS.setStrokeGray:
          strokeGray = args[0] as number;
          break;
        case OPS.setStrokeRGBColor:
          strokeGray = grayOf(args);
          break;
        case OPS.setDash:
          dashed = (args[0] as number[]).length > 0;
          break;
        case OPS.setTextRise:
          textRises.push(args[0] as number);
          break;
        case OPS.setLineWidth:
          lineWidth = args[0] as number;
          lineWidths.push(lineWidth);
          break;
        case OPS.constructPath: {
          const paint = args[0] as number;
          const data = (args[1] as ArrayLike<number>[])[0];
          if (!data) break;
          const raw: Point[] = [];
          for (let k = 0; k < data.length;) {
            const take = PATH_POINTS[data[k++]!] ?? 0;
            for (let t = 0; t < take; t++, k += 2) raw.push({ x: data[k]!, y: data[k + 1]! });
          }
          paths.push({
            rawPoints: raw,
            points: raw.map((p) => toPageMm(apply(ctm, p))),
            paint,
            strokeWidthMm: ptToMm(lineWidth * scaleOf(ctm)),
            form: formStack.at(-1) ?? 0,
            strokeGray,
            dashed,
          });
          break;
        }
      }
    });

    const tc = await page.getTextContent();
    const texts: DrawnText[] = [];
    for (const item of tc.items) {
      if (!('str' in item) || item.str.trim() === '') continue;
      const t = item.transform as number[];
      texts.push({
        str: normaliseText(item.str),
        origin: toPageMm({ x: t[4]!, y: t[5]! }),
        widthMm: ptToMm(item.width),
        // Page space, Y up: an upright run has a > 0, b = 0; a run going up the page a = 0, b > 0.
        vertical: Math.abs(t[0]!) < 1e-6 && t[1]! > 0,
        // fontExtraProperties keeps the name; fonts are loaded by getOperatorList above.
        font: String((page.commonObjs.get(item.fontName) as { name?: unknown }).name ?? ''),
      });
    }
    pages.push({
      widthMm: ptToMm(x1 - x0),
      heightMm: ptToMm(heightPt),
      paths,
      texts,
      lineWidths,
      textRises,
    });
  }
  await task.destroy();
  return pages;
}

export { OPS };

export function segmentLengthMm(p: DrawnPath): number {
  const [a, b] = p.points;
  if (!a || !b || p.points.length !== 2) return Number.NaN;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

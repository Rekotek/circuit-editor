import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { LAB_PARAGRAPH, LAB_SEGMENTS, LAB_TEXTS, labScene } from '../lab/lab-scene.ts';
import {
  controlSheetScene,
  label,
  pageSize,
  textBlock,
  type Orientation,
  type PaperFormat,
} from '../scene/index.ts';
import { inspectPdf, OPS, segmentLengthMm, type DrawnPath } from '../test-support/pdf-inspect.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { hmmToMm } from '../units/index.ts';
import { singlePagePdf, twoUpPdf } from './index.ts';

const fonts = loadTestFonts();
const MM_EPS = 0.01;

const isHorizontal = (p: DrawnPath) =>
  p.points.length === 2 && Math.abs(p.points[0]!.y - p.points[1]!.y) < 1e-6;
const isVertical = (p: DrawnPath) =>
  p.points.length === 2 && Math.abs(p.points[0]!.x - p.points[1]!.x) < 1e-6;

describe('page sizes (MediaBox ±0.01 mm)', () => {
  const cases: [PaperFormat, Orientation, number, number][] = [
    ['A4', 'portrait', 210, 297],
    ['A4', 'landscape', 297, 210],
    ['A5', 'portrait', 148, 210],
    ['A5', 'landscape', 210, 148],
  ];
  for (const [format, orientation, w, h] of cases) {
    it(`${format} ${orientation} = ${w} × ${h} mm`, async () => {
      const size = pageSize(format, orientation);
      const [page] = await inspectPdf(
        await singlePagePdf({ ...size, items: [] }, fonts, { title: 't' }),
      );
      expect(Math.abs(page!.widthMm - w)).toBeLessThanOrEqual(MM_EPS);
      expect(Math.abs(page!.heightMm - h)).toBeLessThanOrEqual(MM_EPS);
    });
  }

  it('two copies: A5 landscape → A4 portrait; A5 portrait → A4 landscape', async () => {
    const land = labScene(fonts);
    const [a] = await inspectPdf(await twoUpPdf(land, fonts, { title: 't' }));
    expect(Math.abs(a!.widthMm - 210)).toBeLessThanOrEqual(MM_EPS);
    expect(Math.abs(a!.heightMm - 297)).toBeLessThanOrEqual(MM_EPS);
    const portrait = { ...pageSize('A5', 'portrait'), items: [] };
    const [b] = await inspectPdf(await twoUpPdf(portrait, fonts, { title: 't' }));
    expect(Math.abs(b!.widthMm - 297)).toBeLessThanOrEqual(MM_EPS);
    expect(Math.abs(b!.heightMm - 210)).toBeLessThanOrEqual(MM_EPS);
  });
});

describe('control segments are 100.00 mm (operator coordinates)', () => {
  it('control sheet', async () => {
    const [page] = await inspectPdf(
      await singlePagePdf(controlSheetScene(fonts), fonts, { title: 't' }),
    );
    const long = page!.paths.filter((p) => p.paint === OPS.stroke && segmentLengthMm(p) > 50);
    const h = long.filter(isHorizontal);
    const v = long.filter(isVertical);
    expect(h).toHaveLength(1);
    expect(v).toHaveLength(1);
    expect(segmentLengthMm(h[0]!)).toBeCloseTo(100, 6);
    expect(segmentLengthMm(v[0]!)).toBeCloseTo(100, 6);
    // 11 ticks on each axis, 10 mm apart.
    const ticksX = page!.paths
      .filter((p) => isVertical(p) && segmentLengthMm(p) < 5)
      .map((p) => p.points[0]!.x)
      .sort((a, b) => a - b);
    const diffs = ticksX.slice(1).map((x, i) => x - ticksX[i]!);
    expect(ticksX).toHaveLength(11);
    for (const d of diffs) expect(d).toBeCloseTo(10, 6);
    expect(page!.texts.some((t) => t.str.includes('должно быть ровно 100 мм'))).toBe(true);
  });

  it('lab card (A5 landscape)', async () => {
    const [page] = await inspectPdf(await singlePagePdf(labScene(fonts), fonts, { title: 't' }));
    const h = page!.paths.find(
      (p) =>
        isHorizontal(p) &&
        Math.abs(p.points[0]!.y - hmmToMm(LAB_SEGMENTS.horizontal.from.y)) < 1e-6 &&
        segmentLengthMm(p) > 50,
    );
    const v = page!.paths.find(
      (p) =>
        isVertical(p) &&
        Math.abs(p.points[0]!.x - hmmToMm(LAB_SEGMENTS.vertical.from.x)) < 1e-6 &&
        segmentLengthMm(p) > 50,
    );
    expect(segmentLengthMm(h!)).toBeCloseTo(100, 6);
    expect(segmentLengthMm(v!)).toBeCloseTo(100, 6);
    expect(h!.points[0]!.x).toBeCloseTo(10, 6);
  });
});

describe('two copies on A4', () => {
  it('the lower copy is the upper one turned 180° about the sheet centre (105; 148.5 mm)', async () => {
    const [page] = await inspectPdf(await twoUpPdf(labScene(fonts), fonts, { title: 't' }));
    const first = page!.paths.filter((p) => p.form === 1);
    const second = page!.paths.filter((p) => p.form === 2);
    expect(first.length).toBeGreaterThan(50);
    expect(second).toHaveLength(first.length);
    first.forEach((p, i) => {
      const q = second[i]!;
      p.points.forEach((pt, k) => {
        expect(q.points[k]!.x + pt.x).toBeCloseTo(210, 6);
        expect(q.points[k]!.y + pt.y).toBeCloseTo(297, 6);
      });
      expect(q.strokeWidthMm).toBeCloseTo(p.strokeWidthMm, 6);
    });
    // The first copy starts at y = 0.5 mm: the horizontal control segment sits 0.5 mm lower than on the card.
    const seg = first.find((p) => isHorizontal(p) && segmentLengthMm(p) > 50)!;
    expect(seg.points[0]!.y).toBeCloseTo(hmmToMm(LAB_SEGMENTS.horizontal.from.y) + 0.5, 6);
    // Bottoms meet at the cut: the lower copy's text is upside down.
    const upright = page!.texts.filter((t) => t.origin.y < 148.5);
    const turned = page!.texts.filter((t) => t.origin.y > 148.5);
    expect(turned).toHaveLength(upright.length);
    turned.forEach((t, i) => {
      expect(t.str).toBe(upright[i]!.str);
      expect(t.origin.x + upright[i]!.origin.x).toBeCloseTo(210, 6);
      expect(t.origin.y + upright[i]!.origin.y).toBeCloseTo(297, 6);
    });
    // Cut mark: a dashed light gray hairline across the sheet at 148.5 mm, outside the forms.
    const cut = page!.paths.filter((p) => p.form === 0 && isHorizontal(p));
    expect(cut).toHaveLength(1);
    expect(cut[0]!.points[0]!.y).toBeCloseTo(148.5, 6);
    expect(segmentLengthMm(cut[0]!)).toBeCloseTo(210, 6);
    expect(cut[0]!.strokeWidthMm).toBeCloseTo(0.1, 6);
    expect(cut[0]!.strokeGray).toBeCloseTo(0.75, 2); // pdfjs reports 8-bit colour
    expect(cut[0]!.dashed).toBe(true);
  });

  it('without the cut mark (ADR-036) the sheet has no drawing of its own, the copies stay', async () => {
    const card = labScene(fonts);
    const [withMark] = await inspectPdf(await twoUpPdf(card, fonts, { title: 't' }));
    const [page] = await inspectPdf(await twoUpPdf(card, fonts, { title: 't', cutMark: false }));
    expect(page!.paths.filter((p) => p.form === 0)).toHaveLength(0);
    expect(page!.paths.some((p) => p.dashed)).toBe(false);
    expect(page!.paths).toHaveLength(withMark!.paths.length - 1);
    expect(page!.texts).toHaveLength(withMark!.texts.length);
  });

  it('a stroke after a gray one is black again', async () => {
    const gray = { width: 10, cap: 'butt' as const, gray: 0.5 };
    const black = { width: 10, cap: 'butt' as const };
    const scene = {
      ...pageSize('A5', 'landscape'),
      items: [
        { kind: 'line' as const, from: { x: 0, y: 1000 }, to: { x: 5000, y: 1000 }, stroke: gray },
        { kind: 'line' as const, from: { x: 0, y: 2000 }, to: { x: 5000, y: 2000 }, stroke: black },
      ],
    };
    const [page] = await inspectPdf(await singlePagePdf(scene, fonts, { title: 't' }));
    const [g, b] = page!.paths.map((p) => p.strokeGray);
    expect(g).toBeCloseTo(0.5, 2);
    expect(b).toBe(0);
  });

  it('portrait A5: copies side by side, offset 148.00 mm in X', async () => {
    const card = { ...pageSize('A5', 'portrait'), items: labScene(fonts).items.slice(0, 1) };
    const [page] = await inspectPdf(await twoUpPdf(card, fonts, { title: 't' }));
    const texts = page!.texts;
    expect(texts).toHaveLength(2);
    expect(texts[1]!.origin.x - texts[0]!.origin.x).toBeCloseTo(148, 6);
    expect(texts[1]!.origin.y - texts[0]!.origin.y).toBeCloseTo(0, 6);
  });

  it('both copies are one Form XObject drawn twice', async () => {
    const doc = await PDFDocument.load(await twoUpPdf(labScene(fonts), fonts, { title: 't' }));
    const page = doc.getPages()[0]!;
    const resources = page.node.Resources()!;
    const xobjects = resources.lookup(PDFName.of('XObject'), PDFDict);
    const names = xobjects.keys();
    expect(names).toHaveLength(1);
    const contents = page.node.Contents();
    const list =
      contents instanceof PDFArray
        ? contents.asArray().map((r) => doc.context.lookup(r))
        : [contents];
    const streams = list.filter((s): s is PDFRawStream => s instanceof PDFRawStream);
    expect(streams.length).toBeGreaterThan(0);
    const text = streams
      .map((s) => new TextDecoder().decode(decodePDFRawStream(s).decode()))
      .join('\n');
    const doOps = text.match(/\/\S+ Do/g) ?? [];
    expect(doOps).toEqual([`${names[0]!.asString()} Do`, `${names[0]!.asString()} Do`]);
  });
});

describe('line thickness', () => {
  it('doubling the base doubles every stroke and junction, coordinates stay', async () => {
    const [a] = await inspectPdf(await singlePagePdf(labScene(fonts, 35), fonts, { title: 't' }));
    const [b] = await inspectPdf(await singlePagePdf(labScene(fonts, 70), fonts, { title: 't' }));
    expect(b!.paths).toHaveLength(a!.paths.length);
    expect(b!.lineWidths).toEqual(a!.lineWidths.map((w) => w * 2));
    let junctions = 0;
    a!.paths.forEach((p, i) => {
      const q = b!.paths[i]!;
      expect(q.paint).toBe(p.paint);
      if (p.paint === OPS.stroke) {
        expect(q.strokeWidthMm).toBeCloseTo(p.strokeWidthMm * 2, 9);
        expect(q.rawPoints).toEqual(p.rawPoints);
      } else {
        // Filled junction dot: same centre, double diameter.
        junctions++;
        const box = (pts: { x: number; y: number }[]) => {
          const xs = pts.map((t) => t.x);
          return {
            c: (Math.min(...xs) + Math.max(...xs)) / 2,
            w: Math.max(...xs) - Math.min(...xs),
          };
        };
        expect(box(q.points).c).toBeCloseTo(box(p.points).c, 9);
        expect(box(q.points).w).toBeCloseTo(box(p.points).w * 2, 9);
      }
    });
    expect(junctions).toBe(2);
    // Text is unchanged, except the captions that print the base value itself.
    const notBase = (t: { str: string }) => !t.str.startsWith('база');
    expect(b!.texts.filter(notBase)).toEqual(a!.texts.filter(notBase));
  });

  it('base 0.35 mm gives 0.35 mm strokes on paper', async () => {
    const [page] = await inspectPdf(await singlePagePdf(labScene(fonts), fonts, { title: 't' }));
    const widths = new Set(
      page!.paths.filter((p) => p.paint === OPS.stroke).map((p) => +p.strokeWidthMm.toFixed(6)),
    );
    expect([...widths].sort()).toEqual([0.175, 0.35, 0.7]);
  });
});

describe('text in the PDF', () => {
  it('contains the test strings', async () => {
    const [page] = await inspectPdf(await singlePagePdf(labScene(fonts), fonts, { title: 't' }));
    const all = page!.texts.map((t) => t.str).join('\n');
    const { question, questionLv, ohm, micro, latvian } = LAB_TEXTS;
    // pdfjs splits a line at a double space, so the letter groups are checked one by one.
    for (const s of [question, questionLv, ohm, micro, ...latvian.split('  ')])
      expect(all).toContain(s);
  });

  it('paragraph line widths and positions in the PDF equal the layout (≤ 0.01 mm)', async () => {
    const card = labScene(fonts);
    const [page] = await inspectPdf(await singlePagePdf(card, fonts, { title: 't' }));
    const p = LAB_PARAGRAPH;
    const lines = textBlock(
      fonts,
      'regular',
      LAB_TEXTS.paragraph,
      { x: p.x, y: p.y },
      { width: p.width, size: p.size, lineHeight: p.lineHeight, align: 'left' },
    );
    expect(lines.length).toBeGreaterThan(5);
    for (const l of lines) {
      const t = page!.texts.find((x) => x.str === l.line.text);
      expect(t, l.line.text).toBeDefined();
      expect(Math.abs(t!.widthMm - hmmToMm(l.line.width))).toBeLessThanOrEqual(0.01);
      expect(t!.origin.x).toBeCloseTo(hmmToMm(l.origin.x), 6);
      expect(t!.origin.y).toBeCloseTo(hmmToMm(l.origin.y), 6);
    }
  });
});

describe('combining marks', () => {
  it('vertical mark offsets (text rise) match the layout and are reset after the line', async () => {
    // A mark without a precomposed form (p + cedilla) keeps its GPOS offset below the descender.
    const text = 'p\u0327 a\u0304';
    const item = label(fonts, 'regular', text, { x: 1000, y: 2000 }, 500, 'left');
    const dys = item.line.glyphs.map((g) => g.dy).filter((dy) => dy !== 0);
    expect(dys.length).toBeGreaterThan(0);
    const [page] = await inspectPdf(
      await singlePagePdf({ ...pageSize('A5', 'landscape'), items: [item, item] }, fonts, {
        title: 't',
      }),
    );
    // Per line: rise to the mark's offset, back to 0 for the next glyph, and 0 at the end.
    const perLine = page!.textRises.length / 2;
    expect(page!.textRises.slice(0, perLine)).toEqual(page!.textRises.slice(perLine));
    expect(page!.textRises.filter((r) => r !== 0)).toEqual(
      [...dys, ...dys].map((d) => +d.toFixed(6)),
    );
    expect(page!.textRises.at(-1)).toBe(0);
  });
});

describe('determinism', () => {
  it('same scene → byte-identical PDF (fixed metadata date, fixed font names)', async () => {
    const a = await twoUpPdf(labScene(fonts), fonts, { title: 't' });
    const b = await twoUpPdf(labScene(fonts), fonts, { title: 't' });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const text = Buffer.from(a).toString('latin1');
    expect(text).toContain('D:20000101000000Z');
  });
});

describe('font embedding (ADR-007)', () => {
  it('subset is much smaller than the full font and keeps every glyph', async () => {
    const card = labScene(fonts);
    const subset = await singlePagePdf(card, fonts, { title: 't' });
    const full = await singlePagePdf(card, fonts, { title: 't', subset: false });
    expect(subset.length).toBeLessThan(full.length / 10);
    const [ps] = await inspectPdf(subset);
    const [pf] = await inspectPdf(full);
    expect(ps!.texts.map((t) => t.str)).toEqual(pf!.texts.map((t) => t.str));
    ps!.texts.forEach((t, i) => expect(t.widthMm).toBeCloseTo(pf!.texts[i]!.widthMm, 9));
  });
});

import fontkit from '@pdf-lib/fontkit';
import {
  concatTransformationMatrix,
  drawObject,
  PDFDocument,
  PDFName,
  popGraphicsState,
  PrintScaling,
  pushGraphicsState,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import {
  compose,
  hmmToPt,
  invert,
  layoutFeatures,
  twoUpLayout,
  type FontId,
  type FontSet,
  type Matrix,
  type Prim,
  type Scene,
} from '../scene/index.ts';
import { drawScene, pageMatrix, type PdfFonts } from './draw.ts';

/** Fixed metadata date: identical input gives byte-identical PDF. */
const PDF_FIXED_DATE = new Date('2000-01-01T00:00:00Z');

export interface PdfOptions {
  readonly title: string;
  /** Embed a glyph subset (default) or the whole font. ADR-007. */
  readonly subset?: boolean;
}

async function newDocument(opts: PdfOptions): Promise<PDFDocument> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.registerFontkit(fontkit);
  doc.setTitle(opts.title);
  doc.setCreator('ECDE');
  doc.setProducer('ECDE (pdf-lib)');
  doc.setCreationDate(PDF_FIXED_DATE);
  doc.setModificationDate(PDF_FIXED_DATE);
  // Ask viewers to default to actual size: "fit to printable area" shrinks A4 by ~3 %
  // (author's print, 2026-11-22: 100 mm segments came out 97 mm).
  doc.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  return doc;
}

function usedFonts(items: readonly Prim[], out = new Set<FontId>()): Set<FontId> {
  for (const p of items) {
    if (p.kind === 'text') out.add(p.font);
    else if (p.kind === 'group') usedFonts(p.children, out);
  }
  return out;
}

async function pageFonts(
  doc: PDFDocument,
  page: PDFPage,
  scene: Scene,
  fonts: FontSet,
  subset: boolean,
): Promise<PdfFonts> {
  const map = new Map<FontId, { font: PDFFont; key: PDFName }>();
  // Sorted: embedding order fixes object numbers.
  for (const id of [...usedFonts(scene.items)].sort()) {
    const face = fonts[id];
    const font = await doc.embedFont(face.bytes, {
      subset,
      customName: face.postscriptName, // no random suffix → deterministic output
      features: layoutFeatures(),
    });
    // Fixed resource name (pdf-lib's newFontDictionary adds a random suffix).
    const key = PDFName.of(`F_${id}`);
    page.node.setFontDictionary(key, font.ref);
    map.set(id, { font, key });
  }
  return {
    get: (id) => {
      const f = map.get(id);
      if (!f) throw new Error(`Font ${id} not embedded`);
      return f;
    },
  };
}

async function addScenePage(
  doc: PDFDocument,
  scene: Scene,
  fonts: FontSet,
  subset: boolean,
): Promise<PDFPage> {
  const page = doc.addPage([hmmToPt(scene.width), hmmToPt(scene.height)]);
  drawScene(page, scene, await pageFonts(doc, page, scene, fonts, subset));
  return page;
}

async function save(doc: PDFDocument): Promise<Uint8Array> {
  return doc.save({ useObjectStreams: false });
}

/** "One card": a page of the scene's size. */
export async function singlePagePdf(
  scene: Scene,
  fonts: FontSet,
  opts: PdfOptions,
): Promise<Uint8Array> {
  const doc = await newDocument(opts);
  await addScenePage(doc, scene, fonts, opts.subset ?? true);
  return save(doc);
}

/** Several pages, one scene each (the symbol approval sheet). Fonts are embedded once. */
export async function multiPagePdf(
  scenes: readonly Scene[],
  fonts: FontSet,
  opts: PdfOptions,
): Promise<Uint8Array> {
  const doc = await newDocument(opts);
  // One embedding for the whole file: every page refers to the same font objects.
  const all: Scene = { width: 0, height: 0, items: scenes.flatMap((s) => s.items) };
  let shared: PdfFonts | null = null;
  for (const scene of scenes) {
    const page = doc.addPage([hmmToPt(scene.width), hmmToPt(scene.height)]);
    if (shared === null) shared = await pageFonts(doc, page, all, fonts, opts.subset ?? true);
    else
      for (const id of usedFonts(all.items))
        page.node.setFontDictionary(shared.get(id).key, shared.get(id).font.ref);
    drawScene(page, scene, shared);
  }
  return save(doc);
}

/**
 * "Two copies of A5 on A4": the card is rendered once into a Form XObject (embedPage)
 * and drawn twice, so both copies are identical by construction. Placement — twoUpLayout:
 * the lower copy of a landscape card is turned 180° (ADR-026). A light gray hairline cut
 * mark runs across the sheet at 148.5 mm.
 */
export async function twoUpPdf(
  card: Scene,
  fonts: FontSet,
  opts: PdfOptions & { cutMark?: boolean },
): Promise<Uint8Array> {
  const layout = twoUpLayout(card, opts.cutMark ?? true);

  // Render the card into its own document first; embedPage copies it as a Form XObject.
  const src = await newDocument(opts);
  await addScenePage(src, card, fonts, opts.subset ?? true);
  const [srcPage] = (await PDFDocument.load(await save(src))).getPages();
  if (!srcPage) throw new Error('Card page missing');

  const doc = await newDocument(opts);
  const xobject = await doc.embedPage(srcPage);
  const sheet = doc.addPage([hmmToPt(layout.sheet.width), hmmToPt(layout.sheet.height)]);
  // One XObject under a fixed name (PDFPage.drawPage would add a random-suffixed key per call).
  const cardName = PDFName.of('Card');
  sheet.node.setXObject(cardName, xobject.ref);
  // The form's own space is points, Y up, origin at its lower-left corner: back to card
  // hundredths of a mm, through the copy's placement, then out to sheet points.
  const fromForm = invert(asMatrix(pageMatrix(card.height)));
  const toSheet = asMatrix(pageMatrix(layout.sheet.height));
  for (const copy of layout.copies) {
    const m = compose(fromForm, copy, toSheet);
    // Round off float noise (0.9999999999999999) so the stream reads 1 and −1.
    const r = (v: number): number => Math.round(v * 1e9) / 1e9 + 0;
    sheet.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(r(m.a), r(m.b), r(m.c), r(m.d), r(m.e), r(m.f)),
      drawObject(cardName),
      popGraphicsState(),
    );
  }
  drawScene(sheet, layout.marks, NO_FONTS);
  return save(doc);
}

const asMatrix = ([a, b, c, d, e, f]: ReturnType<typeof pageMatrix>): Matrix => ({
  a,
  b,
  c,
  d,
  e,
  f,
});

/** For scenes without text (the sheet's cut mark). */
const NO_FONTS: PdfFonts = {
  get: (id) => {
    throw new Error(`Font ${id} not embedded`);
  },
};

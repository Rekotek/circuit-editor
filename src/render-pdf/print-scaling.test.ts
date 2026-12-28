import { PDFDocument, PrintScaling } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { controlSheetScene, documentScene } from '../scene/index.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { singlePagePdf, twoUpPdf } from './index.ts';

const fonts = loadTestFonts();

describe('print scaling', () => {
  it('every PDF asks viewers to print at actual size (/PrintScaling /None)', async () => {
    const card = documentScene(circuitDoc(), fonts);
    const pdfs = [
      await singlePagePdf(card, fonts, { title: 't' }),
      await twoUpPdf(card, fonts, { title: 't' }),
      await singlePagePdf(controlSheetScene(fonts), fonts, { title: 't' }),
    ];
    for (const bytes of pdfs) {
      const doc = await PDFDocument.load(bytes);
      expect(doc.catalog.getViewerPreferences()?.getPrintScaling()).toBe(PrintScaling.None);
    }
  });
});

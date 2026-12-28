import { describe, expect, it } from 'vitest';
import { documentScene } from '../scene/index.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { inspectPdf } from '../test-support/pdf-inspect.ts';
import { singlePagePdf, twoUpPdf } from './index.ts';

const fonts = loadTestFonts();

describe('PDF of the stage 1 circuit', () => {
  it('"one card": A5 landscape, 210 × 148 mm', async () => {
    const [page] = await inspectPdf(
      await singlePagePdf(documentScene(circuitDoc(), fonts), fonts, { title: 't' }),
    );
    expect(page!.widthMm).toBeCloseTo(210, 2);
    expect(page!.heightMm).toBeCloseTo(148, 2);
    expect(page!.texts.map((t) => t.str)).toEqual(
      expect.arrayContaining(['GB1', 'SA1', 'HL1', '4,5 В']),
    );
  });

  it('"two copies": A4 portrait, the lower copy turned 180° about the sheet centre', async () => {
    const [page] = await inspectPdf(
      await twoUpPdf(documentScene(circuitDoc(), fonts), fonts, { title: 't' }),
    );
    expect(page!.widthMm).toBeCloseTo(210, 2);
    expect(page!.heightMm).toBeCloseTo(297, 2);
    const first = page!.paths.filter((p) => p.form === 1);
    const second = page!.paths.filter((p) => p.form === 2);
    expect(first.length).toBeGreaterThan(10);
    expect(second).toHaveLength(first.length);
    first.forEach((p, i) =>
      p.points.forEach((pt, k) => {
        expect(second[i]!.points[k]!.x + pt.x).toBeCloseTo(210, 6);
        expect(second[i]!.points[k]!.y + pt.y).toBeCloseTo(297, 6);
      }),
    );
  });
});

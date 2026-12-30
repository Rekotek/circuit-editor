import { describe, expect, it } from 'vitest';
import type { Doc } from '../model/document.ts';
import { singlePagePdf } from '../render-pdf/index.ts';
import { stage2Doc } from '../test-support/fixtures.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { documentScene } from './index.ts';

/** The document schema has no upper bounds: such values must neither throw nor give NaN. */
const HUGE = Number.MAX_SAFE_INTEGER;
const cases: Record<string, (d: Doc) => Doc> = {
  'huge fonts': (d) => ({ ...d, text: { labelSize: HUGE, textSize: HUGE } }),
  'tiny fonts': (d) => ({ ...d, text: { labelSize: 1, textSize: 1 } }),
  'huge margin and lines': (d) => ({
    ...d,
    page: { ...d.page, margin: HUGE },
    style: { ...d.style, base: HUGE },
  }),
  'parts far away': (d) => ({
    ...d,
    wires: [],
    nodes: [],
    parts: d.parts.map((p) => ({ ...p, x: HUGE, y: -HUGE })),
  }),
  'narrow and far blocks': (d) => ({
    ...d,
    bom: { ...d.bom, visible: true, x: HUGE, y: HUGE, w: 1 },
    texts: d.texts.map((t) => ({ ...t, w: 1, h: 1 })),
  }),
  'a long word': (d) => ({ ...d, texts: d.texts.map((t) => ({ ...t, text: 'щ'.repeat(2000) })) }),
  'characters without a glyph': (d) => ({
    ...d,
    title: '😀\u0000\u200d',
    texts: d.texts.map((t) => ({ ...t, text: '😀\ud800' })),
  }),
};

describe('extreme values', () => {
  const fonts = loadTestFonts();
  it.each(Object.entries(cases))('%s: a scene and a PDF', async (_name, change) => {
    const scene = documentScene(change(stage2Doc()), fonts, { student: false });
    const broken: number[] = [];
    JSON.stringify(scene, (_k, v: unknown) => {
      if (typeof v === 'number' && !Number.isFinite(v)) broken.push(v);
      return v;
    });
    expect(broken).toEqual([]);
    expect((await singlePagePdf(scene, fonts, { title: 'x' })).length).toBeGreaterThan(0);
  });
});

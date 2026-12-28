import { createHash } from 'node:crypto';
import { bodyBox } from '../test-support/body.ts';
import { describe, expect, it } from 'vitest';
import { getSymbol } from '../catalog/index.ts';
import { singlePartDoc } from '../model/single-part.ts';
import { singlePagePdf } from '../render-pdf/index.ts';
import { inspectPdf } from '../test-support/pdf-inspect.ts';
import { documentScene, textOutlines } from './index.ts';
import { parseBars, symbolText } from './symbol-text.ts';
import { parseSymbol, type SymbolText } from '../model/symbol.ts';
import batteryV1 from '../test-support/battery-pack-v1.json' with { type: 'json' };
import npnV1 from '../test-support/npn-v1.json' with { type: 'json' };
import { circuitDoc, stage2Doc } from '../test-support/fixtures.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { placement } from '../units/index.ts';
import type { LinePrim, TextPrim } from './types.ts';

const fonts = loadTestFonts();
const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');

describe('symbol schema additions (stage 4)', () => {
  it('leave the scenes of the stage 1 and stage 2 cards exactly as they were', () => {
    // Hashes taken on main (da8d31f) before the symbol schema got its optional fields.
    // The stage 1 card was made with the battery as it was then (version 1).
    const card = circuitDoc();
    const stage1 = {
      ...card,
      symbols: { ...card.symbols, 'battery-pack': parseSymbol(batteryV1) },
    };
    expect(sha(documentScene(stage1, fonts))).toBe(
      'e1bb766c9c8cae67d726b1e47674c28de3a508a56934086b25f4f274d1c1b8ee',
    );
    // The stage 2 card with the transistor as it was then (version 1, labels moved in version 2).
    // Since 2026-11-23 the labels of its upright parts stand one under the other (the author):
    // the hash of the full card changed with that rule; the pupil's one has no values to stack.
    const card2 = stage2Doc();
    const stage2 = { ...card2, symbols: { ...card2.symbols, npn: parseSymbol(npnV1) } };
    expect(sha(documentScene(stage2, fonts))).toBe(
      '52a972c1132206408fa7a81cc192d5a0f71d5cc80d674e36b3ffc07b6db53b79',
    );
    expect(sha(documentScene(stage2, fonts, { student: true }))).toBe(
      '6ebcc4538187017885640a970f4b5c7f03e36cc39d2ec457fb8fdc30e81b32d8',
    );
  });
});

describe('parseBars', () => {
  it('puts a bar over the word after ~ only', () => {
    expect(parseBars('~OE')).toEqual({ text: 'OE', bars: [[0, 2]] });
    expect(parseBars('PB5 / ~RESET')).toEqual({ text: 'PB5 / RESET', bars: [[6, 11]] });
    expect(parseBars('~A/~B')).toEqual({
      text: 'A/B',
      bars: [
        [0, 1],
        [2, 3],
      ],
    });
    expect(parseBars('SER')).toEqual({ text: 'SER', bars: [] });
    expect(parseBars('~')).toEqual({ text: '', bars: [] });
  });
});

describe('symbolText', () => {
  const name: SymbolText = {
    kind: 'text',
    at: { x: 1000, y: 0 },
    text: '~OE',
    side: 'right',
    small: false,
    turns: true,
  };
  const at = (rotation: 0 | 90 | 180 | 270, mirror: boolean) =>
    symbolText(fonts, name, placement({ x: 0, y: 0, rotation, mirror }), 350);
  const text = (p: ReturnType<typeof at>): TextPrim => p[0] as TextPrim;
  const cap = (fonts.regular.capHeight / fonts.regular.unitsPerEm) * 350;

  it('runs away from the anchor on the side the part transform gives it', () => {
    // 0°: starts at the anchor, centred on it vertically.
    const t0 = text(at(0, false));
    expect(t0.vertical).toBeUndefined();
    expect(t0.origin.x).toBeCloseTo(1000);
    expect(t0.origin.y).toBeCloseTo(cap / 2);
    // 180° and mirrored: ends at the anchor (-1000, 0), still upright.
    for (const t of [text(at(180, false)), text(at(0, true))]) {
      expect(t.vertical).toBeUndefined();
      expect(t.origin.x + t.line.width).toBeCloseTo(-1000);
    }
  });

  it('is written bottom to top when it runs along the vertical axis', () => {
    // 90° clockwise: the anchor is at (0, 1000), the text runs down from it, so it ends there.
    const down = text(at(90, false));
    expect(down.vertical).toBe(true);
    expect(down.origin.y - down.line.width).toBeCloseTo(1000);
    expect(down.origin.x).toBeCloseTo(cap / 2);
    // 270°: the anchor is at (0, -1000), the text runs up from it.
    const up = text(at(270, false));
    expect(up.vertical).toBe(true);
    expect(up.origin.y).toBeCloseTo(-1000);
  });

  it('stays horizontal when the definition does not let it turn', () => {
    const fixed = symbolText(
      fonts,
      { ...name, turns: false, side: 'down', at: { x: 0, y: 500 } },
      placement({ x: 0, y: 0, rotation: 0, mirror: false }),
      350,
    )[0] as TextPrim;
    expect(fixed.vertical).toBeUndefined();
    expect(fixed.origin.x + fixed.line.width / 2).toBeCloseTo(0);
    expect(fixed.origin.y).toBeCloseTo(500 + cap);
  });

  it('draws the bar over the word, above the capitals, along the reading direction', () => {
    const [t, bar] = at(0, false) as [TextPrim, LinePrim];
    expect(bar.from.x).toBeCloseTo(t.origin.x);
    expect(bar.to.x).toBeCloseTo(t.origin.x + t.line.width);
    expect(bar.from.y).toBe(bar.to.y);
    expect(bar.from.y).toBeLessThan(t.origin.y - cap);
    const [tv, barV] = at(90, false) as [TextPrim, LinePrim];
    expect(barV.from.x).toBe(barV.to.x);
    expect(barV.from.x).toBeLessThan(tv.origin.x - cap);
    expect(barV.from.y).toBeCloseTo(tv.origin.y);
  });

  it('sets pin numbers smaller than names', () => {
    const n = symbolText(
      fonts,
      { ...name, text: '16', small: true },
      placement({ x: 0, y: 0, rotation: 0, mirror: false }),
      350,
    )[0] as TextPrim;
    expect(n.size).toBe(280);
  });
});

describe('vertical pin names on screen and in the PDF', () => {
  it('a turned IC: the name starts at the same point in the PDF as in the scene, and runs up', async () => {
    const doc = singlePartDoc(
      getSymbol('ic-74hc595'),
      { x: 10000, y: 7000, rotation: 90, mirror: false },
      { designator: 'DD1', value: '74HC595' },
    );
    const scene = documentScene(doc, fonts);
    const name = scene.items.find(
      (p): p is TextPrim => p.kind === 'text' && p.line.text === 'SRCLK',
    );
    expect(name?.vertical).toBe(true);
    // Screen: the outlines run up the page from the origin, each glyph's box above the previous.
    const ys = textOutlines(fonts, name!).map((g) => g.transform.f);
    expect(ys[0]).toBeCloseTo(name!.origin.y);
    expect([...ys].sort((a, b) => b - a)).toEqual(ys);
    expect(new Set(textOutlines(fonts, name!).map((g) => g.transform.e)).size).toBe(1);
    // PDF: pdfjs reports the same origin and the same advance for the run.
    const [page] = await inspectPdf(await singlePagePdf(scene, fonts, { title: 't' }));
    const drawn = page!.texts.find((t) => t.str === 'SRCLK');
    expect(drawn!.origin.x).toBeCloseTo(name!.origin.x / 100, 3);
    expect(drawn!.origin.y).toBeCloseTo(name!.origin.y / 100, 3);
    expect(drawn!.vertical).toBe(true);
    expect(drawn!.widthMm).toBeCloseTo(name!.line.width / 100, 3);
    expect(page!.texts.find((t) => t.str === 'VCC')!.vertical).toBe(false);
    // An upright name of the same part for comparison.
    const upright = scene.items.find(
      (p): p is TextPrim => p.kind === 'text' && p.line.text === 'VCC',
    );
    expect(upright?.vertical).toBeUndefined();
  });
});

describe('the marking inside the body (NE555 version 2, the author 2026-11-23)', () => {
  const ne555 = getSymbol('ic-ne555');
  const marking = (rotation: 0 | 90) => {
    const doc = singlePartDoc(
      ne555,
      { x: 10000, y: 7000, rotation, mirror: false },
      {
        designator: 'DA1',
        value: 'NE555',
      },
    );
    const texts = documentScene(doc, fonts).items.filter(
      (p): p is TextPrim => p.kind === 'text' && p.line.text === 'NE555',
    );
    expect(texts).toHaveLength(1);
    return texts[0]!;
  };
  const body = bodyBox(ne555)!;

  it('reads up the page while the timer stands, inside the body', () => {
    expect(ne555.labels.valueInside).toBe(true);
    const t = marking(0);
    expect(t.vertical).toBe(true);
    // The whole text lies within the rectangle.
    expect(t.origin.y).toBeLessThan(7000 + body.y + body.h);
    expect(t.origin.y - t.line.width).toBeGreaterThan(7000 + body.y);
    expect(t.origin.x).toBeGreaterThan(10000 + body.x);
    expect(t.origin.x).toBeLessThan(10000 + body.x + body.w);
  });

  it('runs level when the timer is turned by 90°', () => {
    expect(marking(90).vertical).toBeUndefined();
  });

  it('elements whose marking does not fit print none: the parts list names it', () => {
    for (const id of ['ic-cd40106-1', 'ic-cd40106-2'])
      expect(getSymbol(id).labels.value, id).toBeNull();
    // CD4013 writes it inside, in place of the «T» mark (the author, 2026-11-27).
    for (const id of ['ic-ne556-1', 'ic-cd4013-1', 'ic-cd4013-2'])
      expect(getSymbol(id).labels.valueInside, id).toBe(true);
  });
});

describe('labels of a turned part (the author, 2026-11-23)', () => {
  const texts = (rotation: 90 | 270) => {
    const doc = singlePartDoc(
      getSymbol('resistor'),
      { x: 10000, y: 7000, rotation, mirror: false },
      { designator: 'R1', value: '220' },
    );
    const t = documentScene(doc, fonts).items.filter((p): p is TextPrim => p.kind === 'text');
    const by = (s: string) => t.find((p) => p.line.text === s)!;
    return { r1: by('R1'), value: by('220') };
  };

  it('R1 and under it the value, on one side, aligned away from the part', () => {
    for (const rotation of [90, 270] as const) {
      const { r1, value } = texts(rotation);
      expect(value.origin.y, `${rotation}`).toBeGreaterThan(r1.origin.y);
      // Both on the same side of the resistor.
      expect(Math.sign(r1.origin.x - 10000)).toBe(Math.sign(value.origin.x - 10000));
      const right = r1.origin.x > 10000;
      if (right) expect(value.origin.x).toBeCloseTo(r1.origin.x, 6);
      else expect(value.origin.x + value.line.width).toBeCloseTo(r1.origin.x + r1.line.width, 6);
    }
  });
});

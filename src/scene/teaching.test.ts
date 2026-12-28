import { describe, expect, it } from 'vitest';
import { addPart, rotatePart, setValue } from '../commands/commands.ts';
import {
  addBomRow,
  addText,
  setBom,
  setFontSizes,
  setLabelOffset,
  setLang,
  setSubtitle,
  setTitle,
  updateText,
} from '../commands/sheet.ts';
import { getSymbol } from '../catalog/index.ts';
import { netsOf } from '../model/connectivity.ts';
import { checkInvariants } from '../model/invariants.ts';
import {
  newDocument,
  parseDocument,
  PLAIN_TEXT,
  type Doc,
  type TextBlock,
} from '../model/document.ts';
import { singlePagePdf } from '../render-pdf/index.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { inspectPdf } from '../test-support/pdf-inspect.ts';
import { documentScene, layoutDocument } from './document-scene.ts';
import type { Prim, Scene, TextPrim } from './types.ts';

const fonts = loadTestFonts();
const at = (x: number, y: number) => ({ x, y, rotation: 0 as const, mirror: false });

function flat(items: readonly Prim[]): Prim[] {
  return items.flatMap((p) => (p.kind === 'group' ? [p, ...flat(p.children)] : [p]));
}
const texts = (s: Scene): string[] =>
  flat(s.items).flatMap((p) => (p.kind === 'text' ? [p.line.text] : []));
const pdfTexts = async (doc: Doc, student = false): Promise<string[]> => {
  const [page] = await inspectPdf(
    await singlePagePdf(documentScene(doc, fonts, { student }), fonts, { title: doc.title }),
  );
  return page!.texts.map((t) => t.str);
};

/** The stage 1 circuit with a resistor, a power label at its default +4.5V and the parts list shown. */
function card(): Doc {
  let doc = circuitDoc();
  doc = addPart(getSymbol('resistor'), at(10000, 9000), 'r1')(doc);
  doc = setValue('r1', '220 Ω')(doc);
  doc = addPart(getSymbol('power-label'), at(4000, 3000), 'vcc')(doc);
  return setBom({ visible: true, x: 1000, y: 11500, w: 6000 })(doc);
}

describe('parts list (ACCEPTANCE: «Номиналы»)', () => {
  it('a value changed by the command shows in the list on screen and in the PDF', async () => {
    const before = card();
    expect(texts(documentScene(before, fonts))).toContain('R1 — 220 Ω');
    const doc = setValue('r1', '10к')(before);
    const scene = texts(documentScene(doc, fonts));
    expect(scene).toContain('R1 — 10к');
    expect(scene).toContain('10к'); // the label at the part
    expect(scene).not.toContain('R1 — 220 Ω');
    const pdf = await pdfTexts(doc);
    expect(pdf).toContain('R1 — 10к');
    expect(pdf).toContain('Компоненты и номиналы');
  });

  it('heading follows the document language; rows are sorted; parts without a value show the designator only', () => {
    const doc = setLang('lv')(card());
    const scene = texts(documentScene(doc, fonts));
    expect(scene).toContain('Komponentes un nominālvērtības');
    const rows = scene.slice(scene.indexOf('Komponentes un nominālvērtības') + 1);
    expect(rows).toEqual(['GB1 — 4,5 В', 'HL1', 'R1 — 220 Ω', 'SA1']);
  });

  it('manual rows come after the schematic rows; the hidden list draws nothing', () => {
    let doc = addBomRow({ id: 'm1', name: 'Провода', value: '5 шт.' })(card());
    doc = addBomRow({ id: 'm2', name: 'Макетная плата', value: '' })(doc);
    const scene = texts(documentScene(doc, fonts));
    expect(scene.slice(-2)).toEqual(['Провода — 5 шт.', 'Макетная плата']);
    const hidden = texts(documentScene(setBom({ visible: false })(doc), fonts));
    expect(hidden).not.toContain('Компоненты и номиналы');
    expect(hidden).not.toContain('Провода — 5 шт.');
  });
});

describe('pupil variant (ACCEPTANCE: «Ученик»)', () => {
  it('no values on the schematic, lines in the list, net names stay; the document is not changed', async () => {
    const doc = card();
    const json = JSON.stringify(doc);
    const scene = documentScene(doc, fonts, { student: true });
    const t = texts(scene);
    expect(t).not.toContain('220 Ω');
    expect(t).not.toContain('4,5 В');
    expect(t).not.toContain('R1 — 220 Ω');
    expect(t).toEqual(expect.arrayContaining(['R1', 'GB1', 'R1 —', 'GB1 —', 'HL1', '+4.5V']));
    // One fill-in line per part that has a value (R1, GB1), drawn inside the list block.
    const full = documentScene(doc, fonts);
    const lines = (s: Scene) => s.items.filter((p) => p.kind === 'line');
    const added = lines(scene).slice(lines(full).length);
    expect(lines(scene).length - lines(full).length).toBe(2);
    for (const l of added) {
      if (l.kind !== 'line') continue;
      expect(l.from.y).toBe(l.to.y);
      expect(l.to.x - l.from.x).toBeGreaterThanOrEqual(1000);
      expect(l.to.x).toBe(7000);
    }
    expect(JSON.stringify(doc)).toBe(json);
    const pdf = await pdfTexts(doc, true);
    expect(pdf).not.toContain('220 Ω');
    expect(pdf).not.toContain('R1 — 220 Ω');
    expect(pdf).toEqual(expect.arrayContaining(['R1 —', '+4.5V']));
    expect(await pdfTexts(doc)).toContain('220 Ω');
  });
});

describe('text blocks (ACCEPTANCE: «Текст»)', () => {
  const question = 'Как работает эта схема?\nKā darbojas šī shēma?\nR1 = 220 Ω, C1 = 10 µF';

  it('a multi-line question in Cyrillic and Latvian with Ω survives save/load and export', async () => {
    const doc = addText({
      id: 't1',
      x: 1000,
      y: 9000,
      w: 9000,
      h: 2000,
      text: question,
      ...PLAIN_TEXT,
    })(circuitDoc());
    const loaded = parseDocument(JSON.parse(JSON.stringify(doc)));
    expect(loaded).toEqual(doc);
    expect(loaded.texts[0]!.text).toBe(question);
    const lines = question.split('\n');
    expect(texts(documentScene(loaded, fonts))).toEqual(expect.arrayContaining(lines));
    expect(await pdfTexts(loaded)).toEqual(expect.arrayContaining(lines));
    expect(layoutDocument(loaded, fonts).overflowing).toEqual([]);
  });

  it('reports a block whose text does not fit, until the block is made larger', () => {
    const doc = addText({
      id: 't1',
      x: 1000,
      y: 9000,
      w: 3000,
      h: 600,
      text: question,
      ...PLAIN_TEXT,
    })(newDocument());
    expect(layoutDocument(doc, fonts).overflowing).toEqual(['t1']);
    const roomy = updateText('t1', { w: 9000, h: 2000 })(doc);
    expect(layoutDocument(roomy, fonts).overflowing).toEqual([]);
  });
});

describe('title, fonts and label offsets', () => {
  it('title (bold, larger) and subtitle are centred at the top margin', () => {
    const doc = setSubtitle('Занятие 3')(setTitle('Мигалка')(newDocument()));
    const scene = documentScene(doc, fonts);
    const [title, sub] = scene.items.filter((p) => p.kind === 'text');
    expect(title).toMatchObject({ font: 'bold', size: 490 });
    expect(sub).toMatchObject({ font: 'regular', size: 350 });
    if (title?.kind !== 'text' || sub?.kind !== 'text') throw new Error('no title');
    expect(title.origin.x + title.line.width / 2).toBeCloseTo(10500, 6);
    expect(title.origin.y).toBeGreaterThan(1000);
    expect(sub.origin.y).toBeGreaterThan(title.origin.y);
    expect(layoutDocument(doc, fonts).title.y1).toBeLessThan(2500);
  });

  it('font sizes come from the document: labels and teaching text separately', () => {
    const doc = setFontSizes({ labelSize: 500, textSize: 400 })(card());
    const sizes = new Map(
      flat(documentScene(doc, fonts).items).flatMap((p) =>
        p.kind === 'text' ? [[p.line.text, p.size] as const] : [],
      ),
    );
    expect(sizes.get('GB1')).toBe(500);
    expect(sizes.get('220 Ω')).toBe(500);
    expect(sizes.get('R1 — 220 Ω')).toBe(400);
    expect(sizes.get('Без названия')).toBe(560);
  });

  it('a dragged label keeps its offset in the part frame: it turns with the part, text stays upright', () => {
    const base = card();
    const box = (d: Doc) =>
      layoutDocument(d, fonts).labels.find((l) => l.part === 'r1' && l.which === 'value')!.box;
    const moved = setLabelOffset('r1', 'value', { x: 500, y: 250 })(base);
    expect(box(moved).x0 - box(base).x0).toBeCloseTo(500, 6);
    expect(box(moved).y0 - box(base).y0).toBeCloseTo(250, 6);
    // After a quarter turn the offset (500, 250) becomes (−250, 500) on the sheet.
    const turned = rotatePart('r1')(base);
    const turnedMoved = rotatePart('r1')(moved);
    const mid = (b: { x0: number; x1: number; y0: number; y1: number }) => ({
      x: (b.x0 + b.x1) / 2,
      y: (b.y0 + b.y1) / 2,
    });
    expect(box(turnedMoved).y0 - box(turned).y0).toBeCloseTo(500, 6);
    expect(mid(box(turnedMoved)).y - mid(box(turned)).y).toBeCloseTo(500, 6);
    expect(box(turnedMoved).x0 - box(turned).x0).toBeCloseTo(-250, 6);
    expect(netsOf(turnedMoved)).toEqual(netsOf(base));
  });
});

describe('net labels (ACCEPTANCE: «Метки»)', () => {
  const label = (id: string, x: number, name?: string) => (doc: Doc) => {
    const next = addPart(
      getSymbol(name === 'net' ? 'net-label' : 'power-label'),
      at(x, 3000),
      id,
    )(doc);
    return next;
  };
  const netOf = (doc: Doc, pin: string) => netsOf(doc).find((n) => n.includes(pin));

  it('two "+5V" labels join their nets; another name does not', () => {
    let doc = newDocument();
    doc = label('a', 1000)(doc);
    doc = label('b', 5000)(doc);
    doc = setValue('c', '+9V')(label('c', 9000)(doc));
    expect(netOf(doc, 'a:p')).toEqual(['a:p', 'b:p']);
    expect(netOf(doc, 'c:p')).toEqual(['c:p']);
  });

  it('ground is the net GND: a label named GND joins it; empty names join nothing', () => {
    let doc = newDocument();
    doc = addPart(getSymbol('ground'), at(1000, 5000), 'g')(doc);
    doc = setValue('a', 'GND')(label('a', 3000)(doc));
    doc = label('n1', 5000, 'net')(doc);
    doc = label('n2', 7000, 'net')(doc);
    expect(netOf(doc, 'g:gnd')).toEqual(['a:p', 'g:gnd']);
    expect(netOf(doc, 'n1:p')).toEqual(['n1:p']);
    const named = setValue('n2', ' CLK ')(setValue('n1', 'CLK')(doc));
    expect(netOf(named, 'n1:p')).toEqual(['n1:p', 'n2:p']);
  });
});

describe('text block formatting (ADR-025)', () => {
  const line = 'Kā darbojas? Ω';
  const formatted = (patch: Partial<Omit<TextBlock, 'id'>>): Doc =>
    updateText(
      't1',
      patch,
    )(
      addText({ id: 't1', x: 1000, y: 9000, w: 9000, h: 2000, text: line, ...PLAIN_TEXT })(
        newDocument(),
      ),
    );
  const textPrim = (doc: Doc): TextPrim => {
    const t = flat(documentScene(doc, fonts).items).find(
      (p): p is TextPrim => p.kind === 'text' && p.line.text === line,
    );
    if (!t) throw new Error('no text line');
    return t;
  };

  it('bold and italic pick the face of the whole block', () => {
    expect(textPrim(formatted({})).font).toBe('regular');
    expect(textPrim(formatted({ bold: true })).font).toBe('bold');
    expect(textPrim(formatted({ italic: true })).font).toBe('italic');
    expect(textPrim(formatted({ bold: true, italic: true })).font).toBe('boldItalic');
  });

  it('alignment puts each line at the left edge, the middle or the right edge of the block', () => {
    const left = textPrim(formatted({}));
    const width = left.line.width;
    expect(left.origin.x).toBe(1000);
    expect(textPrim(formatted({ align: 'center' })).origin.x).toBeCloseTo(
      1000 + (9000 - width) / 2,
    );
    expect(textPrim(formatted({ align: 'right' })).origin.x).toBeCloseTo(1000 + 9000 - width);
  });

  it('the PDF draws the line in the italic font, right-aligned', async () => {
    const doc = formatted({ italic: true, align: 'right' });
    const [page] = await inspectPdf(
      await singlePagePdf(documentScene(doc, fonts), fonts, { title: '' }),
    );
    const t = page!.texts.find((x) => x.str === line);
    expect(t?.font).toMatch(/NotoSans-Italic$/);
    expect(t!.origin.x + t!.widthMm).toBeCloseTo(100, 1);
    const [bold] = await inspectPdf(
      await singlePagePdf(documentScene(formatted({ bold: true, italic: true }), fonts), fonts, {
        title: '',
      }),
    );
    expect(bold!.texts.find((x) => x.str === line)?.font).toMatch(/NotoSans-BoldItalic$/);
  });

  it('a schema 2 document gets plain left-aligned blocks', () => {
    const v3 = formatted({});
    const v2 = {
      ...v3,
      schema: 2,
      texts: v3.texts.map(({ id, x, y, w, h, text }) => ({ id, x, y, w, h, text })),
    };
    const doc = parseDocument(JSON.parse(JSON.stringify(v2)));
    expect(doc).toEqual(v3);
    expect(checkInvariants(doc)).toEqual([]);
  });

  it('formatting survives save and load', () => {
    const doc = formatted({ bold: true, italic: true, align: 'center' });
    expect(parseDocument(JSON.parse(JSON.stringify(doc))).texts[0]).toMatchObject({
      bold: true,
      italic: true,
      align: 'center',
    });
  });
});

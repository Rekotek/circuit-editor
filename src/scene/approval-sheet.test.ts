import { describe, expect, it } from 'vitest';
import { CATALOG, getSymbol } from '../catalog/index.ts';
import { multiPagePdf } from '../render-pdf/index.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { inspectPdf } from '../test-support/pdf-inspect.ts';
import { APPROVAL_STRINGS, approvalSheetScenes, pinList } from './approval-sheet.ts';
import type { Prim } from './types.ts';

const fonts = loadTestFonts();
const texts = (items: readonly Prim[]): string[] =>
  items.flatMap((p) =>
    p.kind === 'text' ? [p.line.text] : p.kind === 'group' ? texts(p.children) : [],
  );

describe('symbol approval sheet', () => {
  const scenes = approvalSheetScenes(CATALOG, fonts);
  const all = scenes.flatMap((s) => texts(s.items));

  it('is A4 portrait pages with every symbol of the catalog: id, version, both views', () => {
    expect(scenes.length).toBeGreaterThan(1);
    for (const s of scenes) expect([s.width, s.height]).toEqual([21000, 29700]);
    for (const sym of CATALOG) {
      const line = `ID: ${sym.id} · ${APPROVAL_STRINGS.version} ${sym.version}`;
      expect(all.filter((t) => t === line).length, sym.id).toBe(1);
    }
    expect(all.filter((t) => t === '0°').length).toBe(CATALOG.length);
    expect(all.filter((t) => t === '90°').length).toBe(CATALOG.length);
  });

  it('marks the symbols that wait for approval, and only them', () => {
    const pending = CATALOG.filter((s) => s.approval === 'pending').length;
    expect(all.filter((t) => t === APPROVAL_STRINGS.pending).length).toBe(pending);
    expect(all.filter((t) => t === APPROVAL_STRINGS.approved).length).toBe(
      CATALOG.length - pending,
    );
    // A symbol that comes back for approval is marked.
    const waiting = { ...getSymbol('lamp'), approval: 'pending' as const };
    const marked = texts(approvalSheetScenes([waiting, getSymbol('cap')], fonts)[0]?.items ?? []);
    expect(marked.filter((t) => t === APPROVAL_STRINGS.pending).length).toBe(1);
    expect(marked.filter((t) => t === APPROVAL_STRINGS.approved).length).toBe(1);
  });

  it('shows designator, value, pin names and numbers of a symbol in both views', () => {
    const [scene] = approvalSheetScenes([getSymbol('ic-ne555')], fonts);
    const t = texts(scene?.items ?? []);
    for (const s of ['DA1', 'NE555', 'TRIG', 'THRES', 'RES', 'CONT', 'OUT', 'DIS', 'VCC', 'GND'])
      // Twice in the drawings; a wrapped line of the pin list may add one more.
      expect(t.filter((x) => x === s).length, s).toBeGreaterThanOrEqual(2);
    for (let n = 1; n <= 8; n++) expect(t.filter((x) => x === String(n)).length).toBe(2);
    expect(pinList(getSymbol('ic-ne555'))).toBe(
      'Выводы: 1 — GND, 2 — TRIG, 3 — OUT, 4 — /RES, 5 — CONT, 6 — THRES, 7 — DIS, 8 — VCC',
    );
    // A part that prints no pin names on a card gets them here, at the pin ends.
    const [npn] = approvalSheetScenes([getSymbol('npn')], fonts);
    const names = texts(npn?.items ?? []);
    for (const s of ['B', 'C', 'E']) expect(names.filter((x) => x === s).length, s).toBe(2);
    expect(pinList(getSymbol('npn'))).toBe('Выводы: B, C, E (без номеров)');
    // What the symbol shows itself is not repeated: the letters of an RGB LED, polarity signs.
    const [rgb] = approvalSheetScenes([getSymbol('led-rgb-cc')], fonts);
    const letters = texts(rgb?.items ?? []);
    for (const s of ['R', 'G', 'B', 'K']) expect(letters.filter((x) => x === s).length, s).toBe(2);
    const [cell] = approvalSheetScenes([getSymbol('cell')], fonts);
    expect(texts(cell?.items ?? []).filter((x) => x === '+').length).toBe(2);
    expect(texts(cell?.items ?? [])).not.toContain('-');
  });

  it('keeps every cell inside the page', () => {
    const [nano] = approvalSheetScenes([getSymbol('mod-arduino-nano')], fonts);
    expect(approvalSheetScenes([getSymbol('mod-arduino-nano')], fonts).length).toBe(1);
    const rule = nano?.items.findLast((p) => p.kind === 'line');
    expect(rule?.kind === 'line' && rule.from.y).toBeLessThan(29700 - 1000);
  });

  it('goes to a PDF of as many A4 pages, text included', async () => {
    const pdf = await inspectPdf(await multiPagePdf(scenes, fonts, { title: 'approval' }));
    expect(pdf.length).toBe(scenes.length);
    for (const p of pdf) {
      expect(p.widthMm).toBeCloseTo(210, 2);
      expect(p.heightMm).toBeCloseTo(297, 2);
    }
    const text = pdf.flatMap((p) => p.texts.map((t) => t.str)).join('\n');
    for (const sym of CATALOG) expect(text, sym.id).toContain(`ID: ${sym.id} `);
    expect(text).toContain(APPROVAL_STRINGS.approved);
  });
});

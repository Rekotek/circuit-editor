import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { exportWarnings } from '../editor/export-warnings.ts';
import { netFinder, pinKey } from '../model/connectivity.ts';
import type { Doc } from '../model/document.ts';
import { checkInvariants } from '../model/invariants.ts';
import { nodeEnds } from '../model/topology.ts';
import { freeEnds, outOfBounds, touches } from '../model/warnings.ts';
import { singlePagePdf, twoUpPdf } from '../render-pdf/index.ts';
import { layoutDocument } from '../scene/index.ts';
import { parseDocFile } from '../storage/exchange.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { inspectPdf } from '../test-support/pdf-inspect.ts';
import { exampleFiles } from './files.ts';
import { attinyDoc, branchesDoc, EXAMPLES, flasherDoc } from './index.ts';

const fonts = loadTestFonts();
/** Are these pins («R1.2», «DA1.6») all on one net? */
function oneNet(doc: Doc, ...pins: string[]): boolean {
  const net = netFinder(doc);
  const nets = pins.map((p) => {
    const [part = '', pin = ''] = p.split('.');
    return net(pinKey(part, pin));
  });
  return new Set(nets).size === 1;
}
const degrees = (doc: Doc): number[] =>
  [...nodeEnds(doc).values()].map((ends) => ends.length).sort();

describe('example cards (stage 4)', () => {
  it('are sound documents with nothing for the export dialog to warn about', () => {
    for (const e of EXAMPLES) {
      const doc = e.build();
      expect(checkInvariants(doc), e.id).toEqual([]);
      expect(freeEnds(doc), e.id).toEqual([]);
      expect(touches(doc), e.id).toEqual([]);
      expect(outOfBounds(doc), e.id).toEqual([]);
      // Labels and the parts list included: the export dialog has nothing to show.
      expect(exportWarnings(doc, layoutDocument(doc, fonts)), e.id).toEqual({
        offPage: [],
        offMargin: [],
        overflowing: [],
      });
      // Designators follow the placing order, as if drawn by hand: no gaps.
      for (const p of doc.parts) if (p.designator !== null) expect(p.id).toBe(p.designator);
      // Built again, it is the same document.
      expect(e.build()).toEqual(doc);
    }
  });

  it('flasher: an astable NE555 with two LEDs', () => {
    const d = flasherDoc();
    expect(d.parts.find((p) => p.id === 'DA1')?.symbol).toBe('ic-ne555');
    // TRIG and THRES watch the capacitor together with R2.
    expect(oneNet(d, 'DA1.2', 'DA1.6', 'R2.2', 'C1.+')).toBe(true);
    // DISCH sits between R1 and R2.
    expect(oneNet(d, 'DA1.7', 'R1.2', 'R2.1')).toBe(true);
    // Supply: VCC, RESET, R1 and the upper LED chain on +9V with the battery; ground likewise.
    expect(oneNet(d, 'DA1.8', 'DA1.4', 'R1.1', 'R4.1', 'GB1.+')).toBe(true);
    expect(oneNet(d, 'DA1.1', 'C1.-', 'VD1.K', 'GB1.-', 'C2.2')).toBe(true);
    // CONT goes to ground through C2 only.
    expect(oneNet(d, 'DA1.5', 'C2.1')).toBe(true);
    expect(oneNet(d, 'DA1.5', 'DA1.1')).toBe(false);
    // Output: VD1 to ground through R3, VD2 from +9V through R4.
    expect(oneNet(d, 'DA1.3', 'R3.1', 'VD2.K')).toBe(true);
    expect(oneNet(d, 'R3.2', 'VD1.A')).toBe(true);
    expect(oneNet(d, 'R4.2', 'VD2.A')).toBe(true);
    // Nothing is shorted together.
    expect(oneNet(d, 'DA1.8', 'DA1.1')).toBe(false);
    expect(oneNet(d, 'DA1.3', 'DA1.7')).toBe(false);
    expect(oneNet(d, 'DA1.2', 'DA1.7')).toBe(false);
    expect(d.parts.filter((p) => p.symbol === 'led').length).toBe(2);
  });

  it('branches: exactly two T-branches and one node put on a crossing', () => {
    const d = branchesDoc();
    expect(degrees(d)).toEqual([3, 3, 4]);
    const four = [...nodeEnds(d).entries()].find(([, ends]) => ends.length === 4)?.[0];
    expect(d.nodes.find((n) => n.id === four)?.at).toEqual({ x: 13000, y: 5000 });
    // The four branches of the node: the rail both ways, the voltmeter, the LED chain.
    expect(oneNet(d, 'SA1.2', 'HL1.1', 'HL2.1', 'R1.1', 'PV1.+')).toBe(true);
    expect(oneNet(d, 'GB1.-', 'HL1.2', 'HL2.2', 'VD1.K', 'PV1.-')).toBe(true);
    expect(oneNet(d, 'GB1.+', 'SA1.1')).toBe(true);
    expect(oneNet(d, 'GB1.+', 'SA1.2')).toBe(false);
    expect(oneNet(d, 'SA1.2', 'GB1.-')).toBe(false);
  });

  it('attiny: an LED on PB0 through a resistor, a button on PB1 to ground', () => {
    const d = attinyDoc();
    expect(d.parts.find((p) => p.id === 'DD1')?.symbol).toBe('ic-attiny85');
    expect(oneNet(d, 'DD1.5', 'R1.1')).toBe(true);
    expect(oneNet(d, 'R1.2', 'VD1.A')).toBe(true);
    expect(oneNet(d, 'VD1.K', 'DD1.4', 'SB1.2')).toBe(true);
    expect(oneNet(d, 'DD1.6', 'SB1.1')).toBe(true);
    expect(oneNet(d, 'DD1.8', 'R2.1')).toBe(true);
    expect(oneNet(d, 'DD1.1', 'R2.2')).toBe(true);
    expect(oneNet(d, 'DD1.8', 'DD1.4')).toBe(false);
    expect(oneNet(d, 'DD1.5', 'DD1.6')).toBe(false);
  });

  it('files in examples/ and the seed migration are what the builders give', () => {
    for (const f of exampleFiles())
      expect(readFileSync(f.path, 'utf8'), `${f.path} — run npm run examples`).toBe(f.content);
    // A file from examples/ is one the import of «Мои схемы» accepts.
    for (const e of EXAMPLES) {
      const file = parseDocFile(readFileSync(`examples/${e.file}.json`, 'utf8'));
      expect(file.id).toBe(e.id);
      expect(file.doc).toEqual(e.build());
    }
  });

  it('each goes to PDF as one card (A5) and as two copies on A4', async () => {
    for (const e of EXAMPLES) {
      const scene = layoutDocument(e.build(), fonts).scene;
      const [card] = await inspectPdf(await singlePagePdf(scene, fonts, { title: e.id }));
      expect([card?.widthMm, card?.heightMm].map((v) => Math.round(v ?? 0))).toEqual([210, 148]);
      const [sheet] = await inspectPdf(await twoUpPdf(scene, fonts, { title: e.id }));
      expect([sheet?.widthMm, sheet?.heightMm].map((v) => Math.round(v ?? 0))).toEqual([210, 297]);
      const title = e.build().title;
      expect(card?.texts.some((t) => t.str === title)).toBe(true);
    }
  });
});

describe('pupil’s variant and markings', () => {
  it('hides values to work out but keeps the marking of an IC, on the schematic and in the list', () => {
    const texts = (student: boolean): string[] =>
      layoutDocument(flasherDoc(), fonts, { student }).scene.items.flatMap((p) =>
        p.kind === 'text' ? [p.line.text] : [],
      );
    expect(texts(false)).toEqual(expect.arrayContaining(['NE555', '47к', 'DA1 — NE555', 'R2 — 47к']));
    const pupil = texts(true);
    expect(pupil).toEqual(expect.arrayContaining(['NE555', 'DA1 — NE555', 'R2 —']));
    expect(pupil).not.toContain('47к');
    expect(pupil).not.toContain('R2 — 47к');
    // The author can remove the marking: an empty value prints nothing.
    const doc = flasherDoc();
    const cleared = {
      ...doc,
      parts: doc.parts.map((p) => (p.id === 'DA1' ? { ...p, value: '' } : p)),
    };
    const none = layoutDocument(cleared, fonts, { student: true }).scene.items.flatMap((p) =>
      p.kind === 'text' ? [p.line.text] : [],
    );
    expect(none).not.toContain('NE555');
    expect(none).toContain('DA1');
  });
});

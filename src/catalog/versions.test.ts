import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { addPart } from '../commands/commands.ts';
import { checkInvariants } from '../model/invariants.ts';
import { parseDocument, newDocument, type Doc } from '../model/document.ts';
import { parseSymbol } from '../model/symbol.ts';
import { documentScene } from '../scene/index.ts';
import batteryV1 from '../test-support/battery-pack-v1.json' with { type: 'json' };
import cd4013v1 from '../test-support/ic-cd4013-1-v1.json' with { type: 'json' };
import cd4013v2 from '../test-support/ic-cd4013-1-v2.json' with { type: 'json' };
import { bodyBox } from '../test-support/body.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { getSymbol } from './index.ts';
import lock from './symbols.lock.json' with { type: 'json' };

const fonts = loadTestFonts();
const hash = (v: unknown): string =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const dashes = (doc: Doc): number =>
  JSON.stringify(documentScene(doc, fonts)).split('"dash"').length - 1;

describe('symbol versions (SPEC §5)', () => {
  it('a symbol whose content changes gets a new version: the lock holds every published one', () => {
    const locked: Record<string, string> = lock;
    const dir = 'src/catalog/symbols';
    for (const name of readdirSync(dir)) {
      const sym = JSON.parse(readFileSync(`${dir}/${name}`, 'utf8')) as {
        id: string;
        version: number;
      };
      const key = `${sym.id}@${sym.version}`;
      // Missing: run `npm run symbols`. Different: the content changed — raise `version`.
      expect(locked[key], `${key} — raise the version or run npm run symbols`).toBe(hash(sym));
    }
    // The battery of stages 1–3 is still on record as version 1.
    expect(locked['battery-pack@1']).toBe(hash(batteryV1));
    expect(getSymbol('battery-pack').version).toBe(2);
  });

  it('CD4013 version 2 only centres VDD and moves the designator aside (the author, 2026-11-26)', () => {
    expect(lock['ic-cd4013-1@1']).toBe(hash(cd4013v1));
    expect(lock['ic-cd4013-1@2']).toBe(hash(cd4013v2));
    const v1 = parseSymbol(cd4013v1);
    const v2 = parseSymbol(cd4013v2);
    // The body, the mark and every pin but VDD stay where they were.
    const rect = (s: typeof v1) => s.graphics.find((g) => g.kind === 'rect');
    expect(rect(v2)).toEqual(rect(v1));
    const others = (s: typeof v1) => s.pins.filter((p) => p.id !== 'vdd');
    expect(others(v2)).toEqual(others(v1));
    const vdd = (s: typeof v1) => s.pins.find((p) => p.id === 'vdd')!;
    expect(vdd(v2)).toEqual({ ...vdd(v1), at: { x: 0, y: vdd(v1).at.y } });
    expect(v2.labels.designator).not.toEqual(v1.labels.designator);
  });

  it('CD4013: the marking instead of «T», a circle on ~Q beside the bar; pins stay (the author, 2026-11-27)', () => {
    const v2 = parseSymbol(cd4013v2);
    const first = getSymbol('ic-cd4013-1');
    const second = getSymbol('ic-cd4013-2');
    // Versions 4 and 3 (2026-11-27): the circle sits on the body edge. Versions 5 and 4: the
    // circle as thick as the body, empty inside. Versions 6 and 5 (2026-12-10): the name starts
    // with the marking.
    expect([first.version, second.version]).toEqual([6, 5]);
    expect(first.pins).toEqual(v2.pins);
    expect(bodyBox(first)).toEqual(bodyBox(v2));
    for (const s of [first, second]) {
      const texts = s.graphics.flatMap((g) => (g.kind === 'text' ? [g.text] : []));
      expect(texts).not.toContain('T');
      expect(texts).toContain('~Q');
      expect(s.labels.valueInside).toBe(true);
      expect(s.pins.find((p) => p.id === 'nq')?.name).toBe('~Q');
      // One circle, its centre on the body edge on the ~Q row; the pin end is where it was.
      const nq = s.pins.find((p) => p.id === 'nq')!;
      const circles = s.graphics.filter((g) => g.kind === 'circle');
      expect(circles).toEqual([
        expect.objectContaining({ center: { x: nq.at.x - 500, y: nq.at.y }, r: 100 }),
      ]);
    }
  });

  it('a document with the old snapshot opens and draws as before', () => {
    const old: Doc = {
      ...circuitDoc(),
      symbols: { ...circuitDoc().symbols, 'battery-pack': parseSymbol(batteryV1) },
    };
    // Through storage, with the battery exactly as stage 1 wrote it: none of the stage 4 fields.
    expect(JSON.stringify(batteryV1)).not.toContain('"alt"');
    const stored = JSON.stringify({
      ...old,
      symbols: { ...old.symbols, 'battery-pack': batteryV1 },
    });
    const opened = parseDocument(JSON.parse(stored));
    expect(checkInvariants(opened)).toEqual([]);
    expect(opened.symbols['battery-pack']?.version).toBe(1);
    expect(documentScene(opened, fonts)).toEqual(documentScene(old, fonts));
    // Version 1 has a solid line between the cells; version 2 a dashed one.
    expect(dashes(opened)).toBe(0);
  });

  it('a new part in an old document keeps the document snapshot; a new document takes the catalog', () => {
    const battery = getSymbol('battery-pack');
    const at = { x: 5000, y: 3000, rotation: 0, mirror: false } as const;
    const old: Doc = {
      ...circuitDoc(),
      symbols: { ...circuitDoc().symbols, 'battery-pack': parseSymbol(batteryV1) },
    };
    const more = addPart(battery, at, 'gb2')(old);
    expect(more.symbols['battery-pack']?.version).toBe(1);
    expect(dashes(more)).toBe(0);
    const fresh = addPart(battery, at, 'gb1')(newDocument());
    expect(fresh.symbols['battery-pack']?.version).toBe(2);
    expect(dashes(fresh)).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import { netsOf } from '../model/connectivity.ts';
import { parseDocument } from '../model/document.ts';
import { pinPosition, wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { freeEnds, outOfBounds, touches } from '../model/warnings.ts';
import { layoutDocument } from '../scene/document-scene.ts';
import { stage2Doc } from './fixtures.ts';
import { loadTestFonts } from './fonts.ts';

describe('stage 2 demo card', () => {
  const doc = stage2Doc();

  it('is a valid document without warnings', () => {
    expect(checkInvariants(doc)).toEqual([]);
    expect(parseDocument(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(freeEnds(doc)).toEqual([]);
    expect(touches(doc)).toEqual([]);
    expect(outOfBounds(doc)).toEqual([]);
    expect(layoutDocument(doc, loadTestFonts()).overflowing).toEqual([]);
    for (const w of doc.wires) expect(wirePoints(doc, w).length).toBeGreaterThan(1);
  });

  it('has the expected nets: supply, ground through two symbols, the input label', () => {
    const nets = netsOf(doc);
    expect(nets).toContainEqual(['c1:+', 'c2:1', 'r1:1', 'vcc:p', 'vd1:K']);
    expect(nets).toContainEqual(['c1:-', 'c2:2', 'gnd1:gnd', 'gnd2:gnd', 'vd1:A', 'vt1:E']);
    expect(nets).toContainEqual(['in:p', 'r2:1']);
    expect(nets).toContainEqual(['hl1:K', 'vt1:C']);
    expect(
      pinPosition(
        doc,
        doc.parts.find((p) => p.id === 'vt1')!,
        'C',
      ),
    ).toEqual({ x: 5000, y: 9250 });
  });
});

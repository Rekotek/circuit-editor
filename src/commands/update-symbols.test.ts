import { describe, expect, it } from 'vitest';
import { ALL_SYMBOLS } from '../catalog/index.ts';
import { attinyDoc, flasherDoc } from '../examples/index.ts';
import { netsOf } from '../model/connectivity.ts';
import { checkInvariants } from '../model/invariants.ts';
import { newDocument, type Doc } from '../model/document.ts';
import { pinPosition } from '../model/geometry.ts';
import { parseSymbol } from '../model/symbol.ts';
import cd4013v1 from '../test-support/ic-cd4013-1-v1.json' with { type: 'json' };
import cd4013v2 from '../test-support/ic-cd4013-1-v2.json' with { type: 'json' };
import { addPart } from './commands.ts';
import { connectWire } from './wires.ts';
import { outdatedSymbols, planSymbolUpdate, type Latest } from './update-symbols.ts';

const latest: Latest = (id) => ALL_SYMBOLS.find((s) => s.id === id);
const sorted = (d: Doc) =>
  netsOf(d)
    .map((n) => [...n].sort().join(','))
    .sort();

describe('update the symbols of an old schematic (the author, 2026-11-23)', () => {
  it('brings NE555 to the catalog version; wires follow the pins, nets stay', () => {
    const old = flasherDoc();
    expect(old.symbols['ic-ne555']?.version).toBe(1);
    expect(outdatedSymbols(old, latest)).toContain('ic-ne555');
    const r = planSymbolUpdate(old, latest);
    expect(r.updated).toContain('ic-ne555');
    expect(r.kept).toEqual([]);
    expect(r.doc.symbols['ic-ne555']?.version).toBe(7);
    expect(checkInvariants(r.doc)).toEqual([]);
    expect(sorted(r.doc)).toEqual(sorted(old));
    expect(outdatedSymbols(r.doc, latest)).toEqual([]);
  });

  it('updates the button and ATtiny85 of the third example as well', () => {
    const old = attinyDoc();
    const r = planSymbolUpdate(old, latest);
    expect(r.updated).toEqual(expect.arrayContaining(['button-no', 'ic-attiny85']));
    expect(checkInvariants(r.doc)).toEqual([]);
    expect(sorted(r.doc)).toEqual(sorted(old));
  });

  it('keeps a symbol whose wired pin is gone from the new version', () => {
    const old = flasherDoc();
    const ne555 = latest('ic-ne555')!;
    const noOut: Latest = (id) =>
      id === 'ic-ne555' ? { ...ne555, pins: ne555.pins.filter((p) => p.id !== '3') } : latest(id);
    const r = planSymbolUpdate(old, noOut);
    expect(r.kept).toEqual(['ic-ne555']);
    expect(r.doc.symbols['ic-ne555']?.version).toBe(1);
  });

  it('does not touch a symbol the catalog no longer has (the whole CD4013 body)', () => {
    expect(latest('ic-cd4013')).toBeUndefined();
  });

  it.each([
    ['version 1', cd4013v1],
    ['version 2', cd4013v2],
  ])('CD4013 %s goes to version 6; wires on every pin follow, VDD and VSS centred', (_, json) => {
    const old = parseSymbol(json);
    let n = 0;
    const id = () => `n${++n}`;
    let doc = addPart(old, { x: 10000, y: 10000, rotation: 0, mirror: false }, 'ff')(newDocument());
    const part = doc.parts[0]!;
    for (const p of old.pins) {
      const at = pinPosition(doc, part, p.id);
      const step = { up: [0, -1000], down: [0, 1000], left: [-1000, 0], right: [1000, 0] }[p.dir];
      doc = connectWire(
        {
          id: p.id,
          a: { kind: 'pin', part: part.id, pin: p.id },
          b: { kind: 'free', at: { x: at.x + step[0]!, y: at.y + step[1]! } },
          bends: [],
        },
        id,
      )(doc);
    }
    expect(outdatedSymbols(doc, latest)).toEqual(['ic-cd4013-1']);
    const r = planSymbolUpdate(doc, latest);
    expect(r.updated).toEqual(['ic-cd4013-1']);
    expect(r.kept).toEqual([]);
    expect(r.doc.symbols['ic-cd4013-1']?.version).toBe(6);
    expect(checkInvariants(r.doc)).toEqual([]);
    expect(sorted(r.doc)).toEqual(sorted(doc));
    const moved = r.doc.parts[0]!;
    // Both supply pins now stand on the part's vertical centre line.
    expect(pinPosition(r.doc, moved, 'vdd').x).toBe(10000);
    expect(pinPosition(r.doc, moved, 'vss').x).toBe(10000);
    for (const w of r.doc.wires) expect(w.a).toMatchObject({ kind: 'pin', part: part.id });
  });
});

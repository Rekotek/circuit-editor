import { describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog/index.ts';
import { newDocument, NO_LABEL_OFFSETS, type Doc, type WireEnd } from '../model/document.ts';
import { wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { mirrorPart, movePart, rotatePart, transformPart } from './commands.ts';

const symbols = Object.fromEntries(CATALOG.map((s) => [s.id, s]));
const p = (x: number, y: number) => ({ x, y });

/**
 * The owner's C2 (2026-11-24): an electrolytic at (13500, 6750), "+" at 13000 on the left,
 * "−" at 14000 on the right. Wire `l` comes from the left to "+", wire `r` leaves "−" to the right.
 */
function capDoc(symbol = 'cap-electrolytic'): Doc {
  return {
    ...newDocument(),
    symbols,
    parts: [
      {
        id: 'c',
        symbol,
        x: 13500,
        y: 6750,
        rotation: 0,
        mirror: false,
        designator: 'C1',
        value: '',
        labels: NO_LABEL_OFFSETS,
      },
    ],
    nodes: [],
    wires: [
      {
        id: 'l',
        a: { kind: 'free', at: p(11000, 6750) },
        b: { kind: 'pin', part: 'c', pin: symbol === 'cap' ? '1' : '+' },
        bends: [],
      },
      {
        id: 'r',
        a: { kind: 'pin', part: 'c', pin: symbol === 'cap' ? '2' : '-' },
        b: { kind: 'free', at: p(16000, 6750) },
        bends: [],
      },
    ],
  };
}

const wire = (d: Doc, id: string) => {
  const w = d.wires.find((q) => q.id === id);
  if (!w) throw new Error(id);
  return w;
};
const pinOf = (e: WireEnd) => (e.kind === 'pin' ? e.pin : null);

describe('rotate and mirror in place: a wire end keeps its spot (owner, 2026-11-24)', () => {
  it('mirroring the electrolytic swaps the pins under the wires; no wire runs through the body', () => {
    const d = mirrorPart('c', 'x')(capDoc());
    expect(checkInvariants(d)).toEqual([]);
    expect(pinOf(wire(d, 'l').b)).toBe('-');
    expect(pinOf(wire(d, 'r').a)).toBe('+');
    expect(wirePoints(d, wire(d, 'l'))).toEqual([p(11000, 6750), p(13000, 6750)]);
    expect(wirePoints(d, wire(d, 'r'))).toEqual([p(14000, 6750), p(16000, 6750)]);
  });

  it('a half turn in one step (the rotation field) does the same', () => {
    const d = transformPart('c', { x: 13500, y: 6750, rotation: 180, mirror: false })(capDoc());
    expect(pinOf(wire(d, 'l').b)).toBe('-');
    expect(pinOf(wire(d, 'r').a)).toBe('+');
    expect(wirePoints(d, wire(d, 'l'))).toEqual([p(11000, 6750), p(13000, 6750)]);
  });

  it('a quarter turn: no pin at the old spot, the wire follows its pin as before', () => {
    const d = rotatePart('c')(capDoc());
    expect(checkInvariants(d)).toEqual([]);
    expect(pinOf(wire(d, 'l').b)).toBe('+');
    expect(wirePoints(d, wire(d, 'l')).at(-1)).toEqual(p(13500, 6250));
  });

  it('a move never swaps pins, even by the distance between them', () => {
    const d = movePart('c', 1000, 0)(capDoc());
    expect(pinOf(wire(d, 'l').b)).toBe('+');
    expect(pinOf(wire(d, 'r').a)).toBe('-');
  });
});

describe('rotate in place: only a full exchange of spots swaps pins (ADR-023)', () => {
  it('a part whose pins do not all land on old spots keeps every wire on its pin', () => {
    // npn turned a quarter: no pin lands on an old spot, every wire follows its pin.
    const doc: Doc = {
      ...newDocument(),
      symbols,
      parts: [
        {
          id: 't',
          symbol: 'npn',
          x: 10000,
          y: 10000,
          rotation: 0,
          mirror: false,
          designator: 'VT1',
          value: '',
          labels: NO_LABEL_OFFSETS,
        },
      ],
      nodes: [],
      wires: ['B', 'C', 'E'].map((pin) => ({
        id: pin,
        a: { kind: 'pin' as const, part: 't', pin },
        b: { kind: 'free' as const, at: p(2000, 2000) },
        bends: [],
      })),
    };
    // Valid wires: from each pin straight down to a free end.
    const placed: Doc = {
      ...doc,
      wires: doc.wires.map((w) => {
        const at = wirePoints(doc, w)[0]!;
        return { ...w, b: { kind: 'free' as const, at: p(at.x, at.y + 3000) } };
      }),
    };
    expect(checkInvariants(placed)).toEqual([]);
    for (const cmd of [rotatePart('t'), mirrorPart('t', 'x')]) {
      const d = cmd(placed);
      for (const w of d.wires) expect(pinOf(w.a)).toBe(w.id);
    }
    // Flipped upside down, C and E trade places while B stays: a full exchange.
    const flipped = mirrorPart('t', 'y')(placed);
    expect(flipped.wires.map((w) => pinOf(w.a))).toEqual(['B', 'E', 'C']);
  });
});

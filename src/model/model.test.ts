import { describe, expect, it } from 'vitest';
import { CIRCUIT_NETS, circuitDoc, circuitWithNode } from '../test-support/fixtures.ts';
import { checkInvariants } from './invariants.ts';
import { netsOf } from './connectivity.ts';
import { nextDesignator, isDesignatorFree } from './designators.ts';
import { normalizePath, pinAxis, pinPosition, findPart } from './geometry.ts';
import { DOC_SCHEMA_VERSION, newDocument, parseDocument, type Doc } from './document.ts';

describe('document', () => {
  it('new document: A5 landscape, 10 mm margins, base 0.35 mm', () => {
    const d = newDocument();
    expect(d.page).toEqual({ format: 'A5', orientation: 'landscape', margin: 1000 });
    expect(d.style.base).toBe(35);
    expect(checkInvariants(d)).toEqual([]);
  });

  it('round-trips through the zod schema', () => {
    const d = circuitDoc();
    expect(parseDocument(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(() => parseDocument({ ...d, schema: DOC_SCHEMA_VERSION + 1 })).toThrow();
  });
});

describe('geometry', () => {
  it('places pins through mirror → rotate → translate', () => {
    const d = circuitDoc();
    const hl = findPart(d, 'hl1');
    expect(pinPosition(d, hl, '1')).toEqual({ x: 14000, y: 7500 });
    const turned = { ...hl, rotation: 90 as const };
    expect(pinPosition(d, turned, '1')).toEqual({ x: 15000, y: 6500 });
    expect(pinAxis(d, turned, '1')).toBe('v');
    expect(pinAxis(d, hl, '1')).toBe('h');
  });

  it('normalizePath drops zero-length segments, collinear corners and spikes', () => {
    const p = (x: number, y: number) => ({ x, y });
    expect(normalizePath([p(0, 0), p(0, 0), p(10, 0)])).toEqual([p(0, 0), p(10, 0)]);
    expect(normalizePath([p(0, 0), p(5, 0), p(10, 0), p(10, 5)])).toEqual([
      p(0, 0),
      p(10, 0),
      p(10, 5),
    ]);
    expect(normalizePath([p(0, 0), p(10, 0), p(5, 0)])).toEqual([p(0, 0), p(5, 0)]);
    expect(normalizePath([p(0, 0), p(10, 0), p(10, 5), p(10, 5)])).toEqual([
      p(0, 0),
      p(10, 0),
      p(10, 5),
    ]);
  });
});

describe('invariants', () => {
  const broken = (f: (d: Doc) => Doc): string[] => checkInvariants(f(circuitDoc()));

  it('the stage 1 circuit is valid', () => {
    expect(checkInvariants(circuitDoc())).toEqual([]);
    expect(checkInvariants(circuitWithNode())).toEqual([]);
  });

  it('catches a dangling pin reference', () => {
    expect(broken((d) => ({ ...d, parts: d.parts.filter((p) => p.id !== 'sa1') }))).toEqual(
      expect.arrayContaining([expect.stringMatching(/dangling pin/)]),
    );
  });

  it('allows a slanted segment (ADR-024), catches a zero-length one', () => {
    const slant = broken((d) => ({
      ...d,
      wires: d.wires.map((w) => (w.id === 'w1' ? { ...w, bends: [] } : w)),
    }));
    expect(slant).toEqual([]);
    const zero = broken((d) => ({
      ...d,
      wires: d.wires.map((w) =>
        w.id === 'w1'
          ? {
              ...w,
              bends: [
                { x: 4000, y: 7500 },
                { x: 4000, y: 5000 },
              ],
            }
          : w,
      ),
    }));
    expect(zero.join()).toMatch(/w1: segment 1/);
  });

  it('catches duplicate designators and non-integer coordinates', () => {
    expect(
      broken((d) => ({
        ...d,
        parts: d.parts.map((p) => (p.id === 'hl1' ? { ...p, designator: 'SA1' } : p)),
      })).join(),
    ).toMatch(/SA1 is not unique/);
    expect(
      broken((d) => ({
        ...d,
        parts: d.parts.map((p) => (p.id === 'gnd1' ? { ...p, x: 7500.5 } : p)),
      })).join(),
    ).toMatch(/not an integer/);
  });

  it('two grounds without designators are fine', () => {
    const d = circuitDoc();
    const second = { ...d.parts.find((p) => p.id === 'gnd1')!, id: 'gnd2', x: 12500 };
    expect(checkInvariants({ ...d, parts: [...d.parts, second] })).toEqual([]);
  });

  it('a node of degree ≤ 2 is a violation', () => {
    const d = circuitWithNode();
    const errors = checkInvariants({ ...d, wires: d.wires.filter((w) => w.id !== 'w5') });
    expect(errors.join()).toMatch(/node n1: degree 2/);
  });
});

describe('connectivity', () => {
  it('nets of the stage 1 circuit', () => {
    expect(netsOf(circuitDoc())).toEqual(CIRCUIT_NETS);
  });

  it('coinciding coordinates without a wire do not connect', () => {
    const d = circuitDoc();
    // Remove w4 and put the ground pin exactly on GB1 "−": still not connected.
    const touching = {
      ...d,
      parts: d.parts.map((p) => (p.id === 'gnd1' ? { ...p, x: 6000, y: 7500 } : p)),
      wires: d.wires.filter((w) => w.id !== 'w4'),
    };
    // Ground pin is still in GND by name, but nothing else is in GND.
    expect(netsOf(touching)).toContainEqual(['gnd1:gnd']);
  });

  it('two grounds are one net (GND)', () => {
    const d = circuitDoc();
    const g2 = { ...d.parts.find((p) => p.id === 'gnd1')!, id: 'gnd2', x: 12500 };
    const nets = netsOf({ ...d, parts: [...d.parts, g2] });
    expect(nets).toContainEqual(['gb1:-', 'gnd1:gnd', 'gnd2:gnd', 'hl1:2']);
  });

  it('a junction node joins its branches', () => {
    expect(netsOf(circuitWithNode())).toEqual(CIRCUIT_NETS);
  });
});

describe('designators', () => {
  it('takes the smallest free number (ADR-012)', () => {
    const d = circuitDoc();
    const hl = d.parts.find((p) => p.id === 'hl1')!;
    const doc = {
      ...d,
      parts: [
        ...d.parts,
        { ...hl, id: 'hl2', designator: 'HL2' },
        { ...hl, id: 'hl4', designator: 'HL4' },
      ],
    };
    expect(nextDesignator(doc, 'HL')).toBe('HL3');
    expect(nextDesignator(doc, 'R')).toBe('R1');
    expect(isDesignatorFree(doc, 'HL1')).toBe(false);
    expect(isDesignatorFree(doc, 'HL1', 'hl1')).toBe(true);
  });
});

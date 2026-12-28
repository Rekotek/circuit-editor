import { describe, expect, it } from 'vitest';
import { ALL_SYMBOLS, getSymbol } from '../catalog/index.ts';
import { newDocument, parseDocument } from './document.ts';
import { PART_SCALES, isSizable, isSymmetric, scaleCentre, sizedSymbol } from './part-size.ts';
import { GRID, symbolSchema } from './symbol.ts';

const big = PART_SCALES.filter((s) => s !== 100);

describe('sizedSymbol (ADR-031)', () => {
  it('returns the snapshot itself at 100 % and for chips and modules', () => {
    for (const sym of ALL_SYMBOLS) {
      expect(sizedSymbol(sym, 100)).toBe(sym);
      if (!isSizable(sym)) for (const s of big) expect(sizedSymbol(sym, s)).toBe(sym);
    }
    expect(isSizable(getSymbol('ic-ne555'))).toBe(false);
    expect(isSizable(getSymbol('mod-arduino-nano'))).toBe(false);
    expect(isSizable(getSymbol('lamp'))).toBe(true);
  });

  it('finds a centre that keeps every pin on the grid at 150 and 200 % (but the relay and the buzzer at 150 %)', () => {
    // At 125 and 175 % pins 2.5 or 5 mm apart cannot all stay on the grid: some leads shift.
    // The buzzer keeps its legs symmetric rather than exact: they move 1.25 mm apart.
    const shifted = ALL_SYMBOLS.filter(isSizable).flatMap((sym) =>
      ([150, 200] as const)
        .filter((s) => scaleCentre(sym, s) === null)
        .map((s) => `${sym.id} ${s}`),
    );
    expect(shifted.sort()).toEqual(['buzzer 150', 'relay-spdt 150']);
  });

  it('gives a valid symbol: pins on the grid, integer coordinates, the same pin ids', () => {
    for (const sym of ALL_SYMBOLS.filter(isSizable))
      for (const s of big) {
        const out = sizedSymbol(sym, s);
        expect(() => symbolSchema.parse(out), `${sym.id} ${s}`).not.toThrow();
        expect(out.pins.map((p) => p.id)).toEqual(sym.pins.map((p) => p.id));
      }
  });

  it('keeps each lead running from the body to its pin', () => {
    for (const sym of ALL_SYMBOLS.filter(isSizable))
      for (const s of big) {
        const out = sizedSymbol(sym, s);
        sym.graphics.forEach((g, i) => {
          const h = out.graphics[i];
          if (g.kind !== 'line' || h?.kind !== 'line') return;
          sym.pins.forEach((pin, j) => {
            const at = out.pins[j]?.at;
            if (g.to.x === pin.at.x && g.to.y === pin.at.y) expect(h.to).toEqual(at);
            if (g.from.x === pin.at.x && g.from.y === pin.at.y) expect(h.from).toEqual(at);
          });
          // A lead stays horizontal or vertical when it was.
          if (g.from.x === g.to.x) expect(h.from.x, sym.id).toBe(h.to.x);
          if (g.from.y === g.to.y) expect(h.from.y, sym.id).toBe(h.to.y);
        });
      }
  });

  it('pins move away from the body, not into it', () => {
    for (const sym of ALL_SYMBOLS.filter(isSizable))
      for (const s of big) {
        const out = sizedSymbol(sym, s);
        sym.pins.forEach((pin, i) => {
          const at = out.pins[i]?.at;
          if (!at) throw new Error('pin missing');
          if (pin.dir === 'right') expect(at.x).toBeGreaterThan(pin.at.x - GRID);
          if (pin.dir === 'left') expect(at.x).toBeLessThan(pin.at.x + GRID);
        });
      }
  });

  it('a symmetric symbol stays symmetric at every size', () => {
    const across = (pins: readonly { at: { x: number; y: number }; dir: string }[]) => ({
      x: pins.filter((p) => p.dir === 'up' || p.dir === 'down').map((p) => p.at.x),
      y: pins.filter((p) => p.dir === 'left' || p.dir === 'right').map((p) => p.at.y),
    });
    for (const sym of ALL_SYMBOLS.filter(isSizable))
      for (const s of big) {
        const before = across(sym.pins);
        const after = across(sizedSymbol(sym, s).pins);
        for (const axis of ['x', 'y'] as const)
          if (isSymmetric(before[axis]))
            expect(isSymmetric(after[axis]), `${sym.id} ${s}`).toBe(true);
        // Pins on a straight line through the middle (a lamp, a resistor) keep it.
        const ends = sym.pins.map((p) => p.at.x);
        if (sym.pins.length === 2 && ends[0] === -(ends[1] ?? NaN)) {
          const out = sizedSymbol(sym, s).pins.map((p) => p.at.x);
          expect(out[0], `${sym.id} ${s}`).toBe(0 - (out[1] ?? 0));
        }
      }
  });

  it('a lamp at 200 %: circle twice as large, pins 20 mm from the centre', () => {
    const lamp = sizedSymbol(getSymbol('lamp'), 200);
    const circle = lamp.graphics.find((g) => g.kind === 'circle');
    expect(circle?.kind === 'circle' && circle.r).toBe(1000);
    expect(lamp.pins.map((p) => p.at)).toEqual([
      { x: -2000, y: 0 },
      { x: 2000, y: 0 },
    ]);
    // The label keeps its 2.5 mm gap above the circle.
    expect(lamp.labels.designator).toEqual({ x: 0, y: -1250 });
  });

  it('caches: the same object for the same snapshot and scale', () => {
    const lamp = getSymbol('lamp');
    expect(sizedSymbol(lamp, 150)).toBe(sizedSymbol(lamp, 150));
  });
});

describe('document part size', () => {
  it('a new document draws parts at 100 %', () => {
    expect(newDocument().style.partScale).toBe(100);
  });

  it('a schema 3 document migrates to 100 %', () => {
    const fresh: Record<string, unknown> = { ...newDocument(), schema: 3 };
    const style: Record<string, unknown> = { ...newDocument().style };
    delete style.partScale;
    const doc = parseDocument({ ...fresh, style });
    expect(doc.style.partScale).toBe(100);
  });

  it('rejects a size outside the steps', () => {
    const doc = newDocument();
    expect(() => parseDocument({ ...doc, style: { ...doc.style, partScale: 120 } })).toThrow();
  });
});

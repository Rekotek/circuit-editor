import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hmmToMm, hmmToPt, isHmm, mmToHmm, mmToPt, ptToHmm, ptToMm, PT_PER_MM } from './length.ts';

describe('length conversions', () => {
  it('uses 72/25.4 points per millimetre', () => {
    expect(PT_PER_MM).toBeCloseTo(2.834645669, 9);
    expect(mmToPt(25.4)).toBeCloseTo(72, 12);
    expect(hmmToPt(2540)).toBeCloseTo(72, 12);
  });

  it('converts A4 and A5 sizes to points', () => {
    expect(mmToPt(210)).toBeCloseTo(595.2756, 4);
    expect(mmToPt(297)).toBeCloseTo(841.8898, 4);
    expect(mmToPt(148)).toBeCloseTo(419.5276, 4);
  });

  it('rounds millimetres to integer hundredths', () => {
    expect(mmToHmm(0.35)).toBe(35);
    expect(mmToHmm(2.5)).toBe(250);
    expect(mmToHmm(148.5)).toBe(14850);
    expect(mmToHmm(0.004)).toBe(0);
    expect(Object.is(mmToHmm(-0.001), 0)).toBe(true);
    expect(hmmToMm(10000)).toBe(100);
  });

  it('isHmm accepts integers only', () => {
    expect(isHmm(35)).toBe(true);
    expect(isHmm(35.5)).toBe(false);
    expect(isHmm(Number.NaN)).toBe(false);
  });

  it('hmm → mm → hmm is lossless for integers', () => {
    fc.assert(
      fc.property(fc.integer({ min: -10_000_000, max: 10_000_000 }), (h) => {
        expect(mmToHmm(hmmToMm(h))).toBe(h);
      }),
    );
  });

  it('pt ↔ hmm and pt ↔ mm round-trip', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000, max: 1_000_000 }), (h) => {
        expect(ptToHmm(hmmToPt(h))).toBeCloseTo(h, 6);
        expect(ptToMm(mmToPt(h / 100))).toBeCloseTo(h / 100, 9);
      }),
    );
  });
});

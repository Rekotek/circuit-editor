import { describe, expect, it } from 'vitest';
import { parseCutMark, serializeCutMark } from './cut-mark.ts';

describe('cut mark choice (ADR-036)', () => {
  it('is on when nothing is stored or the value is unknown', () => {
    expect(parseCutMark(null)).toBe(true);
    expect(parseCutMark('')).toBe(true);
    expect(parseCutMark('garbage')).toBe(true);
  });

  it('round-trips both values', () => {
    expect(parseCutMark(serializeCutMark(true))).toBe(true);
    expect(parseCutMark(serializeCutMark(false))).toBe(false);
  });
});

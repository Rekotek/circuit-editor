import { describe, expect, it } from 'vitest';
import { parseSharedComputer, serializeSharedComputer } from './shared-computer.ts';

describe('the «Чужой компьютер» choice (ADR-047)', () => {
  it('is off unless it was switched on on this computer', () => {
    expect(parseSharedComputer(null)).toBe(false);
    expect(parseSharedComputer('')).toBe(false);
    expect(parseSharedComputer('true')).toBe(false);
  });

  it('survives a round trip through storage', () => {
    expect(parseSharedComputer(serializeSharedComputer(true))).toBe(true);
    expect(parseSharedComputer(serializeSharedComputer(false))).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  MAX_TITLE_LENGTH,
  isStrongPassword,
  passwordRequest,
  titleWithSuffix,
  userCreateRequest,
} from './contract.ts';

describe('titleWithSuffix', () => {
  it('keeps the suffix and cuts the title, so a copy of a long title is still accepted', () => {
    expect(titleWithSuffix('Мигалка', ' (копия)')).toBe('Мигалка (копия)');
    const long = titleWithSuffix('Т'.repeat(MAX_TITLE_LENGTH), ' (копия)');
    expect(long).toHaveLength(MAX_TITLE_LENGTH);
    expect(long.endsWith('Т (копия)')).toBe(true);
    // A title from before the limit.
    expect(titleWithSuffix('Т'.repeat(5000), ' (копия, 25.11.2026)')).toHaveLength(
      MAX_TITLE_LENGTH,
    );
  });
});

describe('isStrongPassword', () => {
  it('needs 8 characters, a lower and an upper case letter and a digit', () => {
    expect(isStrongPassword('Kruzhok7')).toBe(true);
    expect(isStrongPassword('Кружок2025')).toBe(true);
    expect(isStrongPassword('Krug7')).toBe(false);
    expect(isStrongPassword('kruzhok77')).toBe(false);
    expect(isStrongPassword('KRUZHOK77')).toBe(false);
    expect(isStrongPassword('Kruzhok-sem')).toBe(false);
    expect(isStrongPassword(`Aa1${'x'.repeat(198)}`)).toBe(false);
  });

  it('is what the API accepts for a new password', () => {
    expect(passwordRequest.safeParse({ current: 'x', next: 'Kruzhok7' }).success).toBe(true);
    expect(passwordRequest.safeParse({ current: 'x', next: 'kruzhok77' }).success).toBe(false);
    const student = { login: 'petya', displayName: 'Петя' };
    expect(userCreateRequest.safeParse({ ...student, password: 'Petya2026' }).success).toBe(true);
    expect(userCreateRequest.safeParse({ ...student, password: 'petya-2026' }).success).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../storage/contract.ts';
import { LAST_USER, rememberedUser, startSession } from './services.ts';

const petya: User = { id: 'u1', login: 'petya', displayName: 'Петя', role: 'student' };
const masha: User = { id: 'u2', login: 'masha', displayName: 'Маша', role: 'student' };

describe('the user kept for work without a connection', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('an ordinary session keeps the user on this computer', async () => {
    expect(rememberedUser()).toBeNull();
    await startSession(petya);
    expect(rememberedUser()).toEqual(petya);
  });

  it('a short session keeps nobody: no work without a login on somebody else’s computer (ADR-047)', async () => {
    await startSession(petya, true);
    expect(localStorage.getItem(LAST_USER)).toBeNull();
    expect(rememberedUser()).toBeNull();
  });

  it('a short session forgets the user kept before, the same one or another', async () => {
    await startSession(petya);
    await startSession(petya, true);
    expect(rememberedUser()).toBeNull();
    await startSession(masha);
    await startSession(petya, true);
    expect(rememberedUser()).toBeNull();
  });
});

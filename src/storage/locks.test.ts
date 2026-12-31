import { describe, expect, it, vi } from 'vitest';
import { queueLock, tabsLock } from './locks.ts';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('locks', () => {
  it('queueLock: one after another for one id, side by side for two; a failure frees it', async () => {
    const lock = queueLock();
    const log: string[] = [];
    const job = (name: string, ms: number) => async () => {
      log.push(`${name}+`);
      await wait(ms);
      log.push(`${name}-`);
    };
    const failed = lock('a', () => Promise.reject(new Error('no')));
    await Promise.all([
      expect(failed).rejects.toThrow('no'),
      lock('a', job('a1', 10)),
      lock('a', job('a2', 0)),
      lock('b', job('b', 0)),
    ]);
    expect(log.filter((l) => l.startsWith('a'))).toEqual(['a1+', 'a1-', 'a2+', 'a2-']);
    expect(log.indexOf('b-')).toBeLessThan(log.indexOf('a1-'));
  });

  it('tabsLock names the lock after the database and the document', async () => {
    const names: string[] = [];
    const request = ((name: string, fn: () => Promise<unknown>) => {
      names.push(name);
      return fn();
    }) as LockManager['request'];
    expect(await tabsLock('ecde-u1', { request })('d1', () => Promise.resolve(7))).toBe(7);
    expect(names).toEqual(['ecde-u1:d1']);
  });

  it('tabsLock without Web Locks, or refused by the browser, still runs the work', async () => {
    expect(await tabsLock('x', undefined)('d1', () => Promise.resolve(1))).toBe(1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const request = (() => Promise.reject(new Error('refused'))) as LockManager['request'];
    expect(await tabsLock('x', { request })('d1', () => Promise.resolve(2))).toBe(2);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('tabsLock: an error of the work itself is passed on, the work does not run twice', async () => {
    const request = ((_: string, fn: () => Promise<unknown>) => fn()) as LockManager['request'];
    const work = vi.fn(() => Promise.reject(new Error('disk')));
    await expect(tabsLock('x', { request })('d1', work)).rejects.toThrow('disk');
    expect(work).toHaveBeenCalledOnce();
  });
});

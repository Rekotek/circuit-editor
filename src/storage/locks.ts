/** Runs `fn` when nobody else holds the lock `id`; the callers go one after another. */
export type Lock = <T>(id: string, fn: () => Promise<T>) => Promise<T>;

/** A lock within this page. */
export function queueLock(): Lock {
  const chains = new Map<string, Promise<unknown>>();
  return <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const run = (chains.get(id) ?? Promise.resolve()).then(fn);
    const settled = run.catch(() => undefined);
    chains.set(id, settled);
    void settled.then(() => {
      if (chains.get(id) === settled) chains.delete(id);
    });
    return run;
  };
}

/**
 * A lock shared by all tabs of this browser (Web Locks); `scope` keeps the names of one
 * database apart. Where the browser has none, or refuses it, the lock of this page: saving
 * must go on even then.
 */
export function tabsLock(
  scope: string,
  manager: Pick<LockManager, 'request'> | undefined = globalThis.navigator?.locks,
): Lock {
  const local = queueLock();
  if (!manager) return local;
  return async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    let started = false;
    try {
      return await manager.request(`${scope}:${id}`, () => {
        started = true;
        return fn();
      });
    } catch (e) {
      // The error of `fn` itself goes to the caller: it must not run twice.
      if (started) throw e;
      console.warn('Web Locks refused, the lock of this tab is used', e);
      return local(id, fn);
    }
  };
}

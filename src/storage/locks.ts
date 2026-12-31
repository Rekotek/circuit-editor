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
 * database apart. Saving must go on in any case, so the lock of this page is used instead where
 * the browser has none or refuses it, and when another tab does not let go for `patienceMs`:
 * the work under a lock takes milliseconds, that tab hangs.
 */
export function tabsLock(
  scope: string,
  manager: Pick<LockManager, 'request'> | undefined = globalThis.navigator?.locks,
  patienceMs = 5000,
): Lock {
  const local = queueLock();
  if (!manager) return local;
  /** Names another tab hangs on: not waited for again until they are free. */
  const stuck = new Set<string>();
  return async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const name = `${scope}:${id}`;
    const patience = new AbortController();
    const timer = setTimeout(() => patience.abort(), patienceMs);
    let started = false;
    const options: LockOptions = stuck.has(name)
      ? { ifAvailable: true }
      : { signal: patience.signal };
    try {
      return await manager.request(name, options, async (lock) => {
        clearTimeout(timer);
        started = true;
        if (lock === null) return local(id, fn);
        stuck.delete(name);
        return fn();
      });
    } catch (e) {
      // The error of `fn` itself goes to the caller: it must not run twice.
      if (started) throw e;
      console.warn('Web Locks refused or held too long, the lock of this tab is used', e);
      if (patience.signal.aborted) stuck.add(name);
      return local(id, fn);
    } finally {
      clearTimeout(timer);
    }
  };
}

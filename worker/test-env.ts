import type { D1Database } from '@cloudflare/workers-types';
import { readdirSync, readFileSync } from 'node:fs';
import { getPlatformProxy } from 'wrangler';

/**
 * A real local D1 (workerd) for Worker tests in Node, nothing persisted, nothing remote.
 * Stands in for @cloudflare/vitest-pool-workers, which does not support Vitest 5 yet.
 */
export interface TestDb {
  readonly db: D1Database;
  /**
   * Drop everything and apply the migrations again: a clean database. The example cards of the
   * starting data (migrations/0002) are removed unless `examples` is set, so tests start with
   * no documents.
   */
  reset(opts?: { examples?: boolean }): Promise<void>;
  dispose(): Promise<void>;
}

const MIGRATIONS = 'migrations';

function statements(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export async function applyMigrations(db: D1Database): Promise<void> {
  for (const file of readdirSync(MIGRATIONS).sort()) {
    if (!file.endsWith('.sql')) continue;
    const sql = readFileSync(`${MIGRATIONS}/${file}`, 'utf8');
    await db.batch(statements(sql).map((s) => db.prepare(s)));
  }
}

export async function testDb(): Promise<TestDb> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    remoteBindings: false,
  });
  const db = proxy.env.DB;
  const reset = async (opts: { examples?: boolean } = {}) => {
    await db.batch(
      ['sessions', 'login_failures', 'documents', 'themes', 'users'].map((t) =>
        db.prepare(`DROP TABLE IF EXISTS ${t}`),
      ),
    );
    await applyMigrations(db);
    if (!opts.examples) await db.prepare('DELETE FROM documents').run();
  };
  await reset();
  return { db, reset, dispose: () => proxy.dispose() };
}

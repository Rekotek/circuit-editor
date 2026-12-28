import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { LOCAL_AUTHOR_PASSWORD, passwordSql } from './password-sql.ts';

/**
 * Prepares local development: .dev.vars from the example (when missing), the D1 migrations
 * in the local database, and a local password for the author (login `author`, password
 * LOCAL_AUTHOR_PASSWORD) unless one is set already. Everything is local: nothing is created in the Cloudflare account.
 * Usage: node scripts/local-setup.ts [state-directory [--clean]]
 * --clean empties the given state directory first (e2e runs start from a clean database);
 * it is refused for anything outside .wrangler/.
 */
if (!existsSync('.dev.vars')) {
  copyFileSync('.dev.vars.example', '.dev.vars');
  console.log('Created .dev.vars from .dev.vars.example');
}

const stateDir = process.argv[2];
if (stateDir && process.argv.includes('--clean')) {
  const inside = relative(resolve('.wrangler'), resolve(stateDir));
  if (inside === '' || inside.startsWith('..')) throw new Error(`Refusing to clean ${stateDir}`);
  rmSync(stateDir, { recursive: true, force: true });
}
const where = stateDir ? ['--persist-to', stateDir] : [];
const run = (args: string[]) =>
  execFileSync('npx', ['wrangler', 'd1', ...args, 'ecde', '--local', ...where], {
    stdio: 'inherit',
    env: { ...process.env, CI: '1' },
  });
run(['migrations', 'apply']);

const sqlDir = mkdtempSync(join(tmpdir(), 'ecde-setup-'));
const sqlFile = join(sqlDir, 'author.sql');
writeFileSync(sqlFile, await passwordSql('author', LOCAL_AUTHOR_PASSWORD, { onlyIfUnset: true }));
execFileSync('npx', ['wrangler', 'd1', 'execute', 'ecde', '--local', ...where, '--file', sqlFile], {
  stdio: 'ignore',
  env: { ...process.env, CI: '1' },
});
rmSync(sqlDir, { recursive: true });

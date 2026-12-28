import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { isStrongPassword } from '../src/storage/contract.ts';
import { passwordSql } from './password-sql.ts';

/**
 * Sets an account's password, and optionally its login, outside the site: the author's first
 * password and the way back in when it is forgotten (docs/DEPLOY.md).
 *
 *   node scripts/set-password.ts <user-id> [--login <new-login>] [--local]
 *
 * The password is asked for, never taken from the command line (it would stay in the shell
 * history). With --local the statement is run on the local database; otherwise it is written
 * to a file and the wrangler command for the site's database is printed, for the author to run.
 * All the sessions of the account end.
 */
const args = process.argv.slice(2);
const userId = args[0];
if (!userId || userId.startsWith('--')) {
  console.error('Usage: node scripts/set-password.ts <user-id> [--login <new-login>] [--local]');
  process.exit(2);
}
const loginAt = args.indexOf('--login');
const login = loginAt >= 0 ? args[loginAt + 1] : undefined;
const local = args.includes('--local');

/** Asks without echo on a terminal (the screen may be seen or recorded); piped input as is. */
async function ask(prompt: string): Promise<string> {
  const tty = process.stdin.isTTY;
  const stty = (flag: string) => execFileSync('stty', [flag], { stdio: 'inherit' });
  // terminal: false — readline must not echo what is typed itself (stty only stops the tty's echo).
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  if (tty) stty('-echo');
  try {
    return await rl.question(prompt);
  } finally {
    if (tty) {
      stty('echo');
      process.stdout.write('\n');
    }
    rl.close();
  }
}

const password = await ask(
  `New password for ${userId} (8+ characters, upper and lower case letters, digits): `,
);
if (process.stdin.isTTY && (await ask('Once more: ')) !== password) {
  console.error('The two passwords differ.');
  process.exit(1);
}
if (!isStrongPassword(password)) {
  console.error('The password needs 8+ characters, upper and lower case letters and digits.');
  process.exit(1);
}

const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const sql = `${await passwordSql(userId, password, { login })}\nDELETE FROM sessions WHERE user_id = ${q(userId)};\n`;
const dir = mkdtempSync(join(tmpdir(), 'ecde-password-'));
const file = join(dir, 'set-password.sql');
writeFileSync(file, sql, { mode: 0o600 });

const check = `SELECT id, login, length(password_hash) > 0 AS has_password FROM users WHERE id = ${q(userId)}`;
const wrangler = (where: string, ...rest: string[]) => [
  'wrangler',
  'd1',
  'execute',
  'ecde',
  where,
  '--config',
  'wrangler.jsonc',
  ...rest,
];

if (local) {
  const run = (args: string[]) =>
    execFileSync('npx', args, { encoding: 'utf8', env: { ...process.env, CI: '1' } });
  const found = JSON.parse(run(wrangler('--local', '--json', '--command', check))) as {
    results: unknown[];
  }[];
  try {
    if ((found[0]?.results.length ?? 0) === 0) {
      console.error(`No account with id ${userId} in the local database.`);
      process.exitCode = 1;
    } else {
      run(wrangler('--local', '--file', file));
      console.log(run(wrangler('--local', '--command', check)));
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
} else {
  // The site's database is changed by the author, not by this script (CLAUDE.md, rule 3).
  console.log(`\nWritten: ${file}\nRun it on the site's database (docs/DEPLOY.md):\n`);
  console.log(`  npx ${wrangler('--remote', '--file', file).join(' ')}\n`);
  console.log('Then check that the account exists and has a password (one row, has_password 1):\n');
  console.log(`  npx ${wrangler('--remote', '--command', `"${check}"`).join(' ')}\n`);
  console.log('The file holds the password hash: delete it afterwards:\n');
  console.log(`  rm -r ${dir}\n`);
}

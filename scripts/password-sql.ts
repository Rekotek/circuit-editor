import { hashPassword } from '../worker/passwords.ts';

/** The author's password in local databases only (dev and e2e); the site's is set by hand. */
export const LOCAL_AUTHOR_PASSWORD = 'ecde-local';

/** SQL quoting for values made here (hashes, ids, logins that passed the check below). */
const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/**
 * The statement that sets an account's password (and, optionally, its login), hashed the same
 * way the Worker hashes it. `onlyIfUnset` leaves an account that already has a password alone.
 */
export async function passwordSql(
  userId: string,
  password: string,
  opts: { login?: string; onlyIfUnset?: boolean } = {},
): Promise<string> {
  if (opts.login !== undefined && !/^[A-Za-z0-9._-]{2,32}$/.test(opts.login)) {
    throw new Error(`Login "${opts.login}": latin letters, digits, . _ -, 2 to 32 characters`);
  }
  const h = await hashPassword(password);
  const login = opts.login === undefined ? '' : `, login = ${q(opts.login.toLowerCase())}`;
  const unset = opts.onlyIfUnset ? ' AND password_hash IS NULL' : '';
  return (
    `UPDATE users SET password_hash = ${q(h.hash)}, salt = ${q(h.salt)}, ` +
    `iterations = ${h.iterations}${login} WHERE id = ${q(userId)}${unset};`
  );
}

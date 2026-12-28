import type { D1Database } from '@cloudflare/workers-types';
import type { Account, User } from '../src/storage/contract.ts';
import { HttpError } from './http.ts';
import {
  hashPassword,
  newToken,
  tokenHash,
  verifyPassword,
  type PasswordHash,
} from './passwords.ts';

/** Accounts, sessions and the login guard (ADR-042, docs/DECISIONS.md). */

export const SESSION_COOKIE = 'ecde_session';
const DAY = 24 * 60 * 60 * 1000;
export const SESSION_DAYS = 30;
/** A session of a login on somebody else's computer (ADR-047): this long, never extended. */
export const SHORT_SESSION_MS = 12 * 60 * 60 * 1000;
/** A session is extended at most once a day, not on every request. */
const EXTEND_AFTER = DAY;
export const MAX_FAILURES = 5;
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;

/** The themes a new account starts with: the same names the author started with (0001). */
export const STARTER_THEMES = ['Основы', 'Транзисторы', 'Таймеры', 'Логика', 'Микроконтроллеры'];

interface UserRow {
  id: string;
  login: string;
  display_name: string;
  role: User['role'];
  password_hash: string | null;
  salt: string | null;
  iterations: number | null;
  created_at: string;
  disabled_at: string | null;
}

const toUser = (r: UserRow): User => ({
  id: r.id,
  login: r.login,
  displayName: r.display_name,
  role: r.role,
});

const toAccount = (r: UserRow): Account => ({
  ...toUser(r),
  createdAt: r.created_at,
  disabled: r.disabled_at !== null,
  hasPassword: r.password_hash !== null,
});

const storedHash = (r: UserRow): PasswordHash | null =>
  r.password_hash === null || r.salt === null || r.iterations === null
    ? null
    : { hash: r.password_hash, salt: r.salt, iterations: r.iterations };

const plus = (now: string, ms: number): string => new Date(Date.parse(now) + ms).toISOString();

export async function userById(db: D1Database, id: string): Promise<User | null> {
  const r = await db
    .prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL')
    .bind(id)
    .first<UserRow>();
  return r ? toUser(r) : null;
}

// ---- sessions ----

export async function createSession(
  db: D1Database,
  userId: string,
  now: string,
  short = false,
): Promise<string> {
  const token = newToken();
  const expires = plus(now, short ? SHORT_SESSION_MS : SESSION_DAYS * DAY);
  await db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, short)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(await tokenHash(token), userId, now, expires, short ? 1 : 0)
    .run();
  return token;
}

/**
 * The user of a live session; the session is extended while it is used. `extended`: the
 * browser must get the cookie again with the new lifetime, or it drops the cookie 30 days
 * after the login however much the session is used. A short session (ADR-047) is never
 * extended: it ends 12 hours after the login.
 */
export async function sessionUser(
  db: D1Database,
  token: string,
  now: string,
): Promise<{ user: User; extended: boolean; short: boolean } | null> {
  const hash = await tokenHash(token);
  const r = await db
    .prepare(
      `SELECT u.*, s.expires_at AS session_expires, s.short AS session_short
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND u.disabled_at IS NULL`,
    )
    .bind(hash)
    .first<UserRow & { session_expires: string; session_short: number }>();
  if (!r) return null;
  if (r.session_expires <= now) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
    return null;
  }
  if (r.session_short !== 0) return { user: toUser(r), extended: false, short: true };
  const full = plus(now, SESSION_DAYS * DAY);
  const extended = Date.parse(full) - Date.parse(r.session_expires) >= EXTEND_AFTER;
  if (extended) {
    await db
      .prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
      .bind(full, hash)
      .run();
  }
  return { user: toUser(r), extended, short: false };
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db
    .prepare('DELETE FROM sessions WHERE token_hash = ?')
    .bind(await tokenHash(token))
    .run();
}

/** All sessions of a user, except the one given (the user's own, when changing the password). */
async function deleteSessionsOf(db: D1Database, userId: string, keepToken?: string): Promise<void> {
  const keep = keepToken === undefined ? '' : await tokenHash(keepToken);
  await db
    .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
    .bind(userId, keep)
    .run();
}

// ---- login ----

/** Failures of one login from all addresses together: a guard against guessing from many IPs. */
export const MAX_LOGIN_FAILURES = 30;

/**
 * The address the guard counts by. An IPv6 user gets a whole /64 network from the provider and
 * can change the rest at will, so IPv6 addresses count by their first four groups.
 */
export function ipKey(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.toLowerCase().split('::');
  const h = head === '' ? [] : head.split(':');
  const t = tail === '' ? [] : tail.split(':');
  const groups = ip.includes('::')
    ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]
    : h;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/**
 * Counts an attempt before the password is checked, in one statement: parallel guesses all
 * count. Refuses with 429 when this address has used up its attempts for the login, or when
 * the login has, from all addresses together. `key` is a login, or `password:<user id>` for
 * the current password asked when changing it.
 */
async function countAttempt(db: D1Database, key: string, ip: string, now: string): Promise<void> {
  // Old windows are of no use: the table must not grow with every guess from the internet.
  await db
    .prepare('DELETE FROM login_failures WHERE window_start <= ?')
    .bind(new Date(Date.parse(now) - FAILURE_WINDOW_MS).toISOString())
    .run();
  const mine = await db
    .prepare(
      `INSERT INTO login_failures (login, ip, count, window_start) VALUES (?, ?, 1, ?)
       ON CONFLICT (login, ip) DO UPDATE SET count = count + 1
       RETURNING count, window_start`,
    )
    .bind(key, ipKey(ip), now)
    .first<{ count: number; window_start: string }>();
  const all = await db
    // One address adds at most its own limit: hammering from one computer locks only that one.
    .prepare(
      'SELECT SUM(MIN(count, ?)) AS n, MIN(window_start) AS w FROM login_failures WHERE login = ?',
    )
    .bind(MAX_FAILURES, key)
    .first<{ n: number; w: string }>();
  const refuse = (since: string) => {
    const retryAfter = Math.ceil((Date.parse(since) + FAILURE_WINDOW_MS - Date.parse(now)) / 1000);
    throw new HttpError(429, 'too-many-attempts', { retryAfter });
  };
  if (mine && mine.count > MAX_FAILURES) refuse(mine.window_start);
  if (all && all.n > MAX_LOGIN_FAILURES) refuse(all.w);
}

/** A right password: this address starts over for the key (other addresses do not). */
async function clearAttempts(db: D1Database, key: string, ip: string): Promise<void> {
  await db
    .prepare('DELETE FROM login_failures WHERE login = ? AND ip = ?')
    .bind(key, ipKey(ip))
    .run();
}

/** Spends the same time as a real check when there is no account, so timing does not tell. */
let dummy: Promise<PasswordHash> | undefined;

export async function login(
  db: D1Database,
  rawLogin: string,
  password: string,
  ip: string,
  now: string,
  shortSession = false,
): Promise<{ user: User; token: string }> {
  const loginKey = rawLogin.trim().toLowerCase();
  await countAttempt(db, loginKey, ip, now);
  const r = await db
    .prepare('SELECT * FROM users WHERE login = ? AND disabled_at IS NULL')
    .bind(loginKey)
    .first<UserRow>();
  const stored = r ? storedHash(r) : null;
  let ok = false;
  if (stored) ok = await verifyPassword(password, stored);
  else await verifyPassword(password, await (dummy ??= hashPassword('-')));
  if (!r || !ok) throw new HttpError(401, 'bad-login');
  await clearAttempts(db, loginKey, ip);
  return { user: toUser(r), token: await createSession(db, r.id, now, shortSession) };
}

/** The user's own password: the current one is needed, and guessing it is limited too. */
export async function changePassword(
  db: D1Database,
  user: User,
  current: string,
  next: string,
  keepToken: string | undefined,
  ip: string,
  now: string,
): Promise<void> {
  const key = `password:${user.id}`;
  await countAttempt(db, key, ip, now);
  const r = await db.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first<UserRow>();
  const stored = r ? storedHash(r) : null;
  if (!stored || !(await verifyPassword(current, stored))) throw new HttpError(403, 'bad-password');
  await clearAttempts(db, key, ip);
  await setPassword(db, user.id, next);
  await deleteSessionsOf(db, user.id, keepToken);
}

async function setPassword(db: D1Database, userId: string, password: string): Promise<void> {
  const h = await hashPassword(password);
  await db
    .prepare('UPDATE users SET password_hash = ?, salt = ?, iterations = ? WHERE id = ?')
    .bind(h.hash, h.salt, h.iterations, userId)
    .run();
}

// ---- accounts (admin) ----

export async function listAccounts(db: D1Database): Promise<Account[]> {
  const rows = await db.prepare('SELECT * FROM users ORDER BY created_at, login').all<UserRow>();
  return rows.results.map(toAccount);
}

async function hasPassword(db: D1Database, id: string): Promise<boolean> {
  const r = await db
    .prepare('SELECT password_hash FROM users WHERE id = ?')
    .bind(id)
    .first<{ password_hash: string | null }>();
  return r?.password_hash != null;
}

async function account(db: D1Database, id: string): Promise<Account> {
  const r = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
  if (!r) throw new HttpError(404, 'not-found');
  return toAccount(r);
}

/** A new student with a starting password and the starter themes. */
export async function createAccount(
  db: D1Database,
  req: { login: string; displayName: string; password: string },
  now: string,
): Promise<Account> {
  const id = crypto.randomUUID();
  const h = await hashPassword(req.password);
  const res = await db
    .prepare(
      `INSERT INTO users (id, login, display_name, role, password_hash, salt, iterations, created_at)
       VALUES (?, ?, ?, 'student', ?, ?, ?, ?) ON CONFLICT (login) DO NOTHING`,
    )
    .bind(id, req.login.toLowerCase(), req.displayName, h.hash, h.salt, h.iterations, now)
    .run();
  if (res.meta.changes !== 1) throw new HttpError(409, 'login-taken');
  await db.batch(
    STARTER_THEMES.map((name, i) =>
      db
        .prepare('INSERT INTO themes (id, name, sort, updated_at, owner_id) VALUES (?, ?, ?, ?, ?)')
        .bind(crypto.randomUUID(), name, i + 1, now, id),
    ),
  );
  return account(db, id);
}

/**
 * Rename, set a new password, block or unblock. A new password and a block end every session
 * of the account. A new password also lifts the login lock of the account (ADR-047): a student
 * who used up the attempts signs in with the new password at once, from any address. The admin
 * cannot block their own account (nobody could unblock it).
 */
export async function updateAccount(
  db: D1Database,
  admin: User,
  id: string,
  req: { displayName?: string; password?: string; disabled?: boolean },
  now: string,
  adminToken?: string,
): Promise<Account> {
  const target = await account(db, id);
  if (req.disabled === true && id === admin.id) throw new HttpError(400, 'self-block');
  // The admin's own password changes only with the current one (POST /api/password): a session
  // left open on a classroom computer must not let anyone take the account over. The first
  // password, while there is none, may be set here (docs/DEPLOY.md).
  if (req.password !== undefined && id === admin.id && (await hasPassword(db, id))) {
    throw new HttpError(403, 'own-password');
  }
  if (req.displayName !== undefined) {
    await db
      .prepare('UPDATE users SET display_name = ? WHERE id = ?')
      .bind(req.displayName, id)
      .run();
  }
  if (req.password !== undefined) {
    await setPassword(db, id, req.password);
    await db
      .prepare('DELETE FROM login_failures WHERE login IN (?, ?)')
      .bind(target.login.toLowerCase(), `password:${id}`)
      .run();
  }
  if (req.disabled !== undefined) {
    await db
      .prepare('UPDATE users SET disabled_at = ? WHERE id = ?')
      .bind(req.disabled ? now : null, id)
      .run();
  }
  if (req.password !== undefined || req.disabled === true) {
    // The admin's own first password keeps the session it was set from.
    await deleteSessionsOf(db, id, id === admin.id ? adminToken : undefined);
  }
  return account(db, id);
}

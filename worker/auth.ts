import type { D1Database } from '@cloudflare/workers-types';
import type { User } from '../src/storage/contract.ts';
import { SESSION_COOKIE, SESSION_DAYS, sessionUser } from './accounts.ts';

/** The id of the account that existed before accounts: it owns everything made before them. */
export const AUTHOR_ID = 'author';

export const isHttps = (request: Request): boolean => new URL(request.url).protocol === 'https:';

/**
 * On https the cookie is `__Host-` prefixed: the browser then takes it only from this host,
 * with Secure and Path=/, so a page of another subdomain cannot plant a session of its own.
 * Local http (development, e2e) cannot use the prefix and keeps the plain name.
 */
const cookieName = (request: Request): string =>
  isHttps(request) ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;

export function cookieToken(request: Request): string | undefined {
  const wanted = cookieName(request);
  const header = request.headers.get('Cookie') ?? '';
  for (const part of header.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === wanted) return value.join('=') || undefined;
  }
  return undefined;
}

const secure = (request: Request): string => (isHttps(request) ? '; Secure' : '');

/**
 * `short` (ADR-047): no Max-Age, so the browser drops the cookie when it is closed. Such a
 * cookie is given once, at the login.
 */
export const sessionCookie = (request: Request, token: string, short = false): string =>
  `${cookieName(request)}=${token}; Path=/; HttpOnly; SameSite=Lax${
    short ? '' : `; Max-Age=${SESSION_DAYS * 86400}`
  }${secure(request)}`;

export const clearedCookie = (request: Request): string =>
  `${cookieName(request)}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(request)}`;

/** Who sends the request, and the session token whose cookie must be sent again (extended). */
export interface Caller {
  readonly user: User;
  /** A session of a login on somebody else's computer (ADR-047). */
  readonly short: boolean;
  readonly renew?: string;
}

/** Who sends the request: the session cookie (ADR-042). Null: nobody signed in. */
export async function currentUser(
  request: Request,
  db: D1Database,
  now: string,
): Promise<Caller | null> {
  const token = cookieToken(request);
  if (token) {
    const session = await sessionUser(db, token, now);
    if (session) {
      const caller = { user: session.user, short: session.short };
      return session.extended ? { ...caller, renew: token } : caller;
    }
  }
  return null;
}

import type { D1Database } from '@cloudflare/workers-types';
import {
  MAX_ID_LENGTH,
  duplicateRequest,
  loginRequest,
  moveRequest,
  passwordRequest,
  restoreRequest,
  saveRequest,
  themeCreateRequest,
  themeOrderRequest,
  themeRenameRequest,
  userCreateRequest,
  userUpdateRequest,
  visibilityRequest,
  type User,
} from '../src/storage/contract.ts';
import {
  changePassword,
  createAccount,
  deleteSession,
  listAccounts,
  login,
  updateAccount,
} from './accounts.ts';
import {
  clearedCookie,
  cookieToken,
  currentUser,
  isHttps,
  sessionCookie,
  type Caller,
} from './auth.ts';
import { backup, restore } from './backup.ts';
import {
  createDocument,
  deleteDocument,
  duplicateDocument,
  getDocument,
  listDocuments,
  listShared,
  moveDocument,
  saveDocument,
  setVisibility,
} from './documents.ts';
import { HttpError, json, noContent, parse, readJson } from './http.ts';
import { createTheme, deleteTheme, listThemes, orderThemes, renameTheme } from './themes.ts';

export interface Env {
  readonly DB: D1Database;
}

export interface Deps {
  /** Server time; tests pin it. */
  readonly now?: () => Date;
}

/** `If-Match: 3` or `If-Match: "3"` → 3. */
function revisionOf(header: string): number {
  const n = Number(header.replace(/^"|"$/g, ''));
  if (!Number.isInteger(n) || n < 1)
    throw new HttpError(400, 'bad-request', { message: 'If-Match' });
  return n;
}

/** The id part of a path: decoded, and of the size the contract allows. */
function idFrom(raw: string): string {
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, 'bad-request', { message: 'Malformed id' });
  }
  if (id.length === 0 || id.length > MAX_ID_LENGTH) throw new HttpError(404, 'not-found');
  return id;
}

const withCookie = (res: Response, cookie: string): Response => {
  res.headers.append('Set-Cookie', cookie);
  return res;
};

/** The client address, for the login guard. Local runs have none. */
const clientIp = (request: Request): string => request.headers.get('CF-Connecting-IP') ?? 'local';

/**
 * A request that changes something must come from this site's own pages: a browser always
 * sends Origin with such a request, and another site's page has another origin. Together with
 * SameSite=Lax on the cookie this keeps other sites from acting for a signed-in user.
 */
async function checkOrigin(request: Request): Promise<void> {
  if (request.method === 'GET' || request.method === 'HEAD') return;
  const origin = request.headers.get('Origin');
  if (origin !== null && origin !== new URL(request.url).origin) {
    throw new HttpError(403, 'bad-origin');
  }
  // A body is JSON: a form of another site can only send form or text bodies. A request
  // without a body (logout) may still carry an empty stream: one without a type is read.
  const type = request.headers.get('Content-Type');
  if (type === null) {
    if (request.body !== null && (await request.clone().text()) !== '') {
      throw new HttpError(415, 'json-only');
    }
  } else if (!type.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'json-only');
  }
}

/**
 * The client says which user it works for. Another tab may have signed in as somebody else
 * meanwhile (the cookie is shared by the tabs): then this tab's changes must not land in that
 * user's workspace. The tab is told to sign in again; its queue stays in its own cache.
 */
function checkSameUser(request: Request, user: User): void {
  const expected = request.headers.get('X-ECDE-User');
  if (expected !== null && expected !== user.id) throw new HttpError(401, 'user-changed');
}

async function route(request: Request, env: Env, now: string): Promise<Response> {
  const db = env.DB;
  const { method } = request;
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  const [, api, area, rawId, action, ...rest] = path.split('/');
  const id = rawId === undefined ? undefined : idFrom(rawId);
  const is = (m: string, a: string, withId: boolean, act?: string) =>
    method === m && area === a && (id !== undefined) === withId && action === act;
  if (api !== 'api' || rest.length > 0) throw new HttpError(404, 'not-found');
  await checkOrigin(request);

  if (is('GET', 'health', false)) return json({ ok: true, service: 'ecde' });

  if (is('POST', 'login', false)) {
    const req = parse(loginRequest, await readJson(request));
    const short = req.shortSession === true;
    const r = await login(db, req.login, req.password, clientIp(request), now, short);
    const res = json({ user: r.user, shortSession: short });
    return withCookie(res, sessionCookie(request, r.token, short));
  }
  if (is('POST', 'logout', false)) {
    const token = cookieToken(request);
    if (token) await deleteSession(db, token);
    return withCookie(noContent(), clearedCookie(request));
  }

  const caller = await currentUser(request, db, now);
  if (!caller) throw new HttpError(401, 'unauthorized');
  checkSameUser(request, caller.user);
  try {
    const res = await userRoute(request, db, now, caller, { is, id, area });
    return caller.renew ? withCookie(res, sessionCookie(request, caller.renew)) : res;
  } catch (e) {
    if (!(e instanceof HttpError) || !caller.renew) throw e;
    const res = json({ error: e.code, ...e.extra }, e.status);
    return withCookie(res, sessionCookie(request, caller.renew));
  }
}

interface Match {
  readonly is: (m: string, a: string, withId: boolean, act?: string) => boolean;
  readonly id: string | undefined;
  readonly area: string | undefined;
}

function requireAdmin(user: User): void {
  if (user.role !== 'admin') throw new HttpError(403, 'admin-only');
}

async function userRoute(
  request: Request,
  db: D1Database,
  now: string,
  { user, short }: Caller,
  { is, id, area }: Match,
): Promise<Response> {
  // `shortSession`: the client must not keep this user for work without a connection.
  if (is('GET', 'me', false)) return json({ user, shortSession: short });
  if (is('POST', 'password', false)) {
    const req = parse(passwordRequest, await readJson(request));
    await changePassword(
      db,
      user,
      req.current,
      req.next,
      cookieToken(request),
      clientIp(request),
      now,
    );
    return noContent();
  }

  if (is('GET', 'documents', false)) return json({ documents: await listDocuments(db, user.id) });
  if (is('GET', 'shared', false)) return json({ documents: await listShared(db, user) });
  if (id !== undefined && area === 'documents') {
    if (is('GET', 'documents', true)) return json(await getDocument(db, id, user));
    if (is('PUT', 'documents', true)) {
      const req = parse(saveRequest, await readJson(request));
      const ifMatch = request.headers.get('If-Match');
      if (ifMatch !== null) {
        return json({
          meta: await saveDocument(db, id, revisionOf(ifMatch), req.body, now, user),
        });
      }
      if (request.headers.get('If-None-Match') !== '*')
        throw new HttpError(428, 'precondition-required');
      const r = await createDocument(db, id, req.body, req.themeId ?? null, now, user);
      return json({ meta: r.meta }, r.created ? 201 : 200);
    }
    if (is('PATCH', 'documents', true)) {
      const raw = await readJson(request);
      if (typeof raw === 'object' && raw !== null && 'visibility' in raw) {
        const req = parse(visibilityRequest, raw);
        return json({ meta: await setVisibility(db, id, req.visibility, user) });
      }
      const req = parse(moveRequest, raw);
      return json({ meta: await moveDocument(db, id, req.themeId, user) });
    }
    if (is('DELETE', 'documents', true)) {
      await deleteDocument(db, id, now, user);
      return noContent();
    }
    if (is('POST', 'documents', true, 'duplicate')) {
      const req = parse(duplicateRequest, await readJson(request));
      return json({ meta: await duplicateDocument(db, id, req.id, req.title, now, user) }, 201);
    }
  }

  if (is('GET', 'themes', false)) return json({ themes: await listThemes(db, user.id) });
  if (is('PUT', 'themes', false)) {
    const req = parse(themeOrderRequest, await readJson(request));
    return json({ themes: await orderThemes(db, req.order, now, user.id) });
  }
  if (is('POST', 'themes', false)) {
    const req = parse(themeCreateRequest, await readJson(request));
    return json({ theme: await createTheme(db, req.id, req.name, now, user) }, 201);
  }
  if (id !== undefined && area === 'themes') {
    if (is('PATCH', 'themes', true)) {
      const req = parse(themeRenameRequest, await readJson(request));
      return json({ theme: await renameTheme(db, id, req.name, now, user.id) });
    }
    if (is('DELETE', 'themes', true)) {
      await deleteTheme(db, id, now, user.id);
      return noContent();
    }
  }

  if (is('GET', 'backup', false)) return json(await backup(db, now, user.id));
  if (is('POST', 'restore', false)) {
    const data = parse(restoreRequest, await readJson(request));
    return json(await restore(db, data, now, user));
  }

  if (area === 'users') {
    requireAdmin(user);
    if (is('GET', 'users', false)) return json({ users: await listAccounts(db) });
    if (is('POST', 'users', false)) {
      const req = parse(userCreateRequest, await readJson(request));
      return json({ user: await createAccount(db, req, now) }, 201);
    }
    if (id !== undefined && is('PATCH', 'users', true)) {
      const req = parse(userUpdateRequest, await readJson(request));
      return json({ user: await updateAccount(db, user, id, req, now, cookieToken(request)) });
    }
  }

  throw new HttpError(404, 'not-found');
}

/**
 * A year of https only for this host (ADR-047): after one answer the browser no longer sends
 * the first request over http. Without includeSubDomains: the zone has other subdomains.
 */
export const HSTS = 'max-age=31536000';

async function answer(request: Request, env: Env, deps: Deps): Promise<Response> {
  try {
    return await route(request, env, (deps.now?.() ?? new Date()).toISOString());
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.code, ...e.extra }, e.status);
    console.error('API error', e);
    return json({ error: 'internal' }, 500);
  }
}

/** The whole API: every /api/* request but login, logout and health needs a signed-in user. */
export async function handle(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  const res = await answer(request, env, deps);
  // Browsers ignore the header over http, and local development must not get it.
  if (isHttps(request)) res.headers.set('Strict-Transport-Security', HSTS);
  return res;
}

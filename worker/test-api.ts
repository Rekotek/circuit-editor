import { createAccount, createSession } from './accounts.ts';
import { handle, type Env } from './app.ts';
import { AUTHOR_ID } from './auth.ts';
import { testDb, type TestDb } from './test-env.ts';

/**
 * Calls the Worker's handler directly against a clean local D1, signed in with a real session:
 * as the author (admin) unless `as` names another account.
 */
export interface TestApi extends TestDb {
  readonly env: Env;
  /** Server clock of the next requests. */
  setNow(iso: string): void;
  /** Whose session the next requests carry; null sends no cookie. */
  as(userId: string | null): void;
  /** A new student account (password `Password-<login>-1`); returns its id. */
  addStudent(login: string, displayName?: string): Promise<string>;
  call(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Response>;
  /** Same, expecting the status; returns the parsed JSON body. */
  ok<T = Record<string, unknown>>(
    status: number,
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<T>;
}

export async function testApi(): Promise<TestApi> {
  const t = await testDb();
  const env: Env = { DB: t.db };
  let now = new Date('2026-11-22T10:00:00.000Z');
  let who: string | null = AUTHOR_ID;
  const tokens = new Map<string, string>();
  const cookie = async (): Promise<Record<string, string>> => {
    if (who === null) return {};
    let token = tokens.get(who);
    if (token === undefined) {
      token = await createSession(t.db, who, now.toISOString());
      tokens.set(who, token);
    }
    return { Cookie: `ecde_session=${token}` };
  };
  const call: TestApi['call'] = async (method, path, body, headers = {}) =>
    handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(await cookie()),
          ...headers,
        },
        body:
          body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      }),
      env,
      { now: () => now },
    );
  return {
    ...t,
    reset: async (opts) => {
      tokens.clear();
      who = AUTHOR_ID;
      await t.reset(opts);
    },
    env,
    setNow: (iso) => {
      now = new Date(iso);
    },
    as: (userId) => {
      who = userId;
    },
    addStudent: async (login, displayName = login) =>
      (
        await createAccount(
          t.db,
          { login, displayName, password: `Password-${login}-1` },
          now.toISOString(),
        )
      ).id,
    call,
    ok: async <T>(
      status: number,
      method: string,
      path: string,
      body?: unknown,
      headers?: Record<string, string>,
    ) => {
      const res = await call(method, path, body, headers);
      const text = await res.text();
      if (res.status !== status) {
        throw new Error(`${method} ${path}: expected ${status}, got ${res.status} ${text}`);
      }
      return (text === '' ? null : JSON.parse(text)) as T;
    },
  };
}

export const CREATE = { 'If-None-Match': '*' };
export const ifMatch = (revision: number): Record<string, string> => ({
  'If-Match': String(revision),
});

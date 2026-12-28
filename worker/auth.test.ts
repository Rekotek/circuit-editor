import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handle, type Env } from './app.ts';
import { testDb, type TestDb } from './test-env.ts';

/** No request in this file may reach the database: a refused request touches nothing. */
const noDb = new Proxy(
  {},
  {
    get: () => () => {
      throw new Error('database touched');
    },
  },
) as D1Database;

describe('who is signed in: only the session cookie (ADR-042, docs/DECISIONS.md)', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await testDb();
  });
  afterAll(() => db.dispose());

  const status = async (
    env: Env,
    token: string | null,
    url = 'https://schemes.example.com/api/me',
  ) => {
    const headers = token === null ? undefined : { 'Cf-Access-Jwt-Assertion': token };
    return (await handle(new Request(url, { headers }), env)).status;
  };

  it('nobody signed in: 401 on every /api/* path but health, login and logout, before the database', async () => {
    const env: Env = { DB: noDb };
    for (const path of [
      '/api/me',
      '/api/documents',
      '/api/documents/d1',
      '/api/shared',
      '/api/themes',
      '/api/backup',
      '/api/users',
      '/api/nothing',
    ]) {
      expect(await status(env, null, `https://schemes.example.com${path}`), path).toBe(401);
    }
    expect(await status(env, null, 'https://schemes.example.com/api/health')).toBe(200);
    const res = await handle(
      new Request('https://schemes.example.com/api/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
      env,
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
    // A body that is not JSON (what a form of another site can send) is refused first.
    const form = await handle(
      new Request('https://schemes.example.com/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: '{"login":"author","password":"x"}',
      }),
      env,
    );
    expect(form.status).toBe(415);
    // A POST without a body (logout) passes, whatever stream the runtime gives it.
    const logout = await handle(
      new Request('https://schemes.example.com/api/logout', {
        method: 'POST',
        body: new ReadableStream({ start: (c) => c.close() }),
        duplex: 'half',
      } as RequestInit),
      env,
    );
    expect(logout.status).toBe(204);
  });

  it('https answers carry Strict-Transport-Security, http answers do not (ADR-047)', async () => {
    const env: Env = { DB: db.db };
    const hsts = async (url: string, init?: RequestInit) =>
      (await handle(new Request(url, init), env)).headers.get('Strict-Transport-Security');
    const site = 'https://schemes.example.com';
    // An answer, a refusal, an unknown path and an answer without a body alike.
    expect(await hsts(`${site}/api/health`)).toBe('max-age=31536000');
    expect(await hsts(`${site}/api/me`)).toBe('max-age=31536000');
    expect(await hsts(`${site}/api/nothing/at/all/here`)).toBe('max-age=31536000');
    expect(await hsts(`${site}/api/logout`, { method: 'POST' })).toBe('max-age=31536000');
    // A failure inside the handler too.
    const broken = await handle(
      new Request(`${site}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"login":"author","password":"x"}',
      }),
      { DB: noDb },
    );
    expect(broken.status).toBe(500);
    expect(broken.headers.get('Strict-Transport-Security')).toBe('max-age=31536000');
    for (const path of ['/api/health', '/api/me']) {
      expect(await hsts(`http://localhost${path}`)).toBeNull();
    }
  });

  it('an Access JWT header signs nobody in: Access is off the host', async () => {
    const jwt = `${btoa('{"alg":"RS256","kid":"k1"}')}.${btoa('{"email":"author@example.com"}')}.sig`;
    expect(await status({ DB: db.db }, jwt)).toBe(401);
    expect(await status({ DB: db.db }, 'not.a.jwt')).toBe(401);
  });
});

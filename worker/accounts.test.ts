import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Account, Theme, User } from '../src/storage/contract.ts';
import {
  FAILURE_WINDOW_MS,
  MAX_FAILURES,
  MAX_LOGIN_FAILURES,
  SHORT_SESSION_MS,
  STARTER_THEMES,
  ipKey,
} from './accounts.ts';
import { handle } from './app.ts';
import { testApi, type TestApi } from './test-api.ts';

describe('login, sessions and accounts (ADR-042, docs/DECISIONS.md)', () => {
  let api: TestApi;
  let now: Date;
  beforeAll(async () => {
    api = await testApi();
  });
  beforeEach(async () => {
    await api.reset();
    now = new Date('2026-12-10T10:00:00.000Z');
    api.setNow(now.toISOString());
  });
  afterAll(() => api.dispose());

  /** A request as a browser sends it: only the cookie it was given, no test session. */
  const browser = async (
    method: string,
    path: string,
    opts: {
      body?: unknown;
      cookie?: string;
      ip?: string;
      url?: string;
      origin?: string;
      user?: string;
    } = {},
  ): Promise<Response> =>
    handle(
      new Request(`${opts.url ?? 'http://localhost'}${path}`, {
        method,
        headers: {
          ...(opts.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(opts.cookie === undefined ? {} : { Cookie: opts.cookie }),
          ...(opts.ip === undefined ? {} : { 'CF-Connecting-IP': opts.ip }),
          ...(opts.origin === undefined ? {} : { Origin: opts.origin }),
          ...(opts.user === undefined ? {} : { 'X-ECDE-User': opts.user }),
        },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      }),
      api.env,
      { now: () => now },
    );

  const cookieOf = (res: Response): string => {
    const set = res.headers.get('Set-Cookie') ?? '';
    return set.split(';')[0] ?? '';
  };

  const signIn = async (login: string, password: string, ip?: string) =>
    browser('POST', '/api/login', { body: { login, password }, ip });

  it('a student signs in with login and password; the cookie opens the API', async () => {
    await api.addStudent('petya', 'Петя');
    const res = await signIn('Petya', 'Password-petya-1');
    expect(res.status).toBe(200);
    const { user, shortSession } = (await res.json()) as { user: User; shortSession: boolean };
    expect(shortSession).toBe(false);
    expect(user).toMatchObject({ login: 'petya', displayName: 'Петя', role: 'student' });
    const set = res.headers.get('Set-Cookie') ?? '';
    expect(set).toMatch(/^ecde_session=[\w-]{40,}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=/);
    expect(set).not.toContain('Secure');
    const me = await browser('GET', '/api/me', { cookie: cookieOf(res) });
    expect(await me.json()).toEqual({ user, shortSession: false });
  });

  it('on https the cookie is Secure and __Host- prefixed; only that name opens the API', async () => {
    await api.addStudent('petya');
    const url = 'https://schemes.example.com';
    const res = await browser('POST', '/api/login', {
      body: { login: 'petya', password: 'Password-petya-1' },
      url,
    });
    const set = res.headers.get('Set-Cookie') ?? '';
    expect(set).toMatch(/^__Host-ecde_session=/);
    expect(set).toContain('; Secure');
    const cookie = cookieOf(res);
    expect((await browser('GET', '/api/me', { cookie, url })).status).toBe(200);
    // A cookie without the prefix may come from another subdomain: it is not a session here.
    const planted = cookie.replace('__Host-', '');
    expect((await browser('GET', '/api/me', { cookie: planted, url })).status).toBe(401);
  });

  it('a tab working for another user is refused: 401 user-changed, nothing is written', async () => {
    await api.addStudent('petya');
    await api.addStudent('masha');
    const res = await signIn('masha', 'Password-masha-1');
    const { user: masha } = (await res.json()) as { user: User };
    const cookie = cookieOf(res);
    const petyaId = (await api.ok<{ users: Account[] }>(200, 'GET', '/api/users')).users.find(
      (u) => u.login === 'petya',
    )?.id;
    const put = await browser('POST', '/api/themes', {
      cookie,
      user: petyaId,
      body: { id: 'theme-from-another-tab', name: 'Чужая тема' },
    });
    expect(put.status).toBe(401);
    expect(await put.json()).toEqual({ error: 'user-changed' });
    const themes = await browser('GET', '/api/themes', { cookie, user: masha.id });
    expect(themes.status).toBe(200);
    const list = ((await themes.json()) as { themes: Theme[] }).themes;
    expect(list.map((t) => t.name)).not.toContain('Чужая тема');
  });

  it('the session token is stored only as its hash', async () => {
    await api.addStudent('petya');
    const token = cookieOf(await signIn('petya', 'Password-petya-1')).split('=')[1] ?? '';
    const rows = await api.db.prepare('SELECT token_hash FROM sessions').all<{
      token_hash: string;
    }>();
    expect(rows.results.length).toBeGreaterThan(0);
    for (const r of rows.results) expect(r.token_hash).not.toBe(token);
  });

  it('wrong password, unknown login, the author before a password is set: 401 bad-login', async () => {
    await api.addStudent('petya');
    for (const [login, password] of [
      ['petya', 'wrong-password'],
      ['nobody', 'Password-petya-1'],
      ['author', ''],
      ['author', 'anything'],
    ] as const) {
      const res = await signIn(login, password);
      expect(res.status, login).toBe(401);
      expect(await res.json()).toEqual({ error: 'bad-login' });
      expect(res.headers.get('Set-Cookie')).toBeNull();
    }
  });

  it(`${MAX_FAILURES} failures from one address lock that login there for the window`, async () => {
    await api.addStudent('petya');
    for (let i = 0; i < MAX_FAILURES; i++) {
      expect((await signIn('petya', 'wrong-password', '1.1.1.1')).status).toBe(401);
    }
    const locked = await signIn('petya', 'Password-petya-1', '1.1.1.1');
    expect(locked.status).toBe(429);
    expect(await locked.json()).toEqual({
      error: 'too-many-attempts',
      retryAfter: FAILURE_WINDOW_MS / 1000,
    });
    // Another address is not locked: a student cannot lock the author out of every computer.
    expect((await signIn('petya', 'Password-petya-1', '2.2.2.2')).status).toBe(200);
    // After the window the right password works again, and the count starts over.
    now = new Date(now.getTime() + FAILURE_WINDOW_MS);
    expect((await signIn('petya', 'Password-petya-1', '1.1.1.1')).status).toBe(200);
    expect(
      (await api.db.prepare('SELECT COUNT(*) AS n FROM login_failures').first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it('parallel guesses all count: no more than the limit get past the check', async () => {
    await api.addStudent('petya');
    const answers = await Promise.all(
      Array.from({ length: 12 }, () => signIn('petya', 'wrong-password', '1.1.1.1')),
    );
    const statuses = answers.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 401)).toHaveLength(MAX_FAILURES);
    expect(statuses.filter((s) => s === 429)).toHaveLength(12 - MAX_FAILURES);
  });

  it(`a login takes at most ${MAX_LOGIN_FAILURES} failures from all addresses together`, async () => {
    await api.addStudent('petya');
    for (let i = 0; i < MAX_LOGIN_FAILURES; i++) {
      const ip = `10.0.${Math.floor(i / MAX_FAILURES)}.1`;
      expect((await signIn('petya', 'wrong-password', ip)).status).toBe(401);
    }
    expect((await signIn('petya', 'Password-petya-1', '10.9.9.9')).status).toBe(429);
    // Another login is not touched.
    await api.addStudent('masha');
    expect((await signIn('masha', 'Password-masha-1', '10.9.9.9')).status).toBe(200);
  });

  it('one address hammering a login does not lock it for the other addresses', async () => {
    await api.addStudent('petya');
    for (let i = 0; i < MAX_LOGIN_FAILURES + 5; i++) {
      await signIn('petya', 'wrong-password', '10.0.0.1');
    }
    expect((await signIn('petya', 'Password-petya-1', '10.0.0.1')).status).toBe(429);
    expect((await signIn('petya', 'Password-petya-1', '10.0.0.2')).status).toBe(200);
  });

  it('IPv6 addresses of one /64 network count together', async () => {
    expect(ipKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:0db8:0001:0002:bbbb:cccc:dddd:eeee')).toBe('2001:db8:1:2::/64');
    expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipKey('203.0.113.5')).toBe('203.0.113.5');
    await api.addStudent('petya');
    for (let i = 0; i < MAX_FAILURES; i++) {
      await signIn('petya', 'wrong-password', `2001:db8:1:2:${i + 1}::1`);
    }
    expect((await signIn('petya', 'Password-petya-1', '2001:db8:1:2:ffff::9')).status).toBe(429);
  });

  it('failures in an old window do not add up with new ones', async () => {
    await api.addStudent('petya');
    for (let i = 0; i < MAX_FAILURES - 1; i++) await signIn('petya', 'x', '1.1.1.1');
    now = new Date(now.getTime() + FAILURE_WINDOW_MS + 1);
    for (let i = 0; i < MAX_FAILURES - 1; i++) await signIn('petya', 'x', '1.1.1.1');
    expect((await signIn('petya', 'Password-petya-1', '1.1.1.1')).status).toBe(200);
  });

  it('logout ends the session and clears the cookie', async () => {
    await api.addStudent('petya');
    const cookie = cookieOf(await signIn('petya', 'Password-petya-1'));
    const out = await browser('POST', '/api/logout', { cookie });
    expect(out.status).toBe(204);
    expect(out.headers.get('Set-Cookie')).toMatch(/^ecde_session=; .*Max-Age=0/);
    expect((await browser('GET', '/api/me', { cookie })).status).toBe(401);
  });

  it('a session lasts 30 days from its last use', async () => {
    await api.addStudent('petya');
    const cookie = cookieOf(await signIn('petya', 'Password-petya-1'));
    const day = 24 * 60 * 60 * 1000;
    // The same day: nothing to extend, no new cookie.
    expect((await browser('GET', '/api/me', { cookie })).headers.get('Set-Cookie')).toBeNull();
    now = new Date(now.getTime() + 20 * day);
    const used = await browser('GET', '/api/me', { cookie });
    expect(used.status).toBe(200);
    // The browser gets the cookie again with the full lifetime, or it would drop it at day 30.
    expect(used.headers.get('Set-Cookie')).toBe(
      `${cookie}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}`,
    );
    now = new Date(now.getTime() + 25 * day);
    expect((await browser('GET', '/api/me', { cookie })).status).toBe(200);
    now = new Date(now.getTime() + 31 * day);
    expect((await browser('GET', '/api/me', { cookie })).status).toBe(401);
    expect(
      (await api.db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it('«Чужой компьютер»: the cookie ends with the browser, the session in 12 hours (ADR-047)', async () => {
    await api.addStudent('petya');
    const body = { login: 'petya', password: 'Password-petya-1', shortSession: true };
    const res = await browser('POST', '/api/login', { body });
    expect(res.status).toBe(200);
    // The answer says so, at the login and on every start of the page after it: the client
    // then does not keep the user for work without a connection.
    expect(await res.clone().json()).toMatchObject({ shortSession: true });
    const me = await browser('GET', '/api/me', { cookie: cookieOf(res) });
    expect(await me.json()).toMatchObject({ user: { login: 'petya' }, shortSession: true });
    // No Max-Age and no Expires: the browser drops the cookie when it is closed.
    expect(res.headers.get('Set-Cookie')).toMatch(
      /^ecde_session=[\w-]{40,}; Path=\/; HttpOnly; SameSite=Lax$/,
    );
    const cookie = cookieOf(res);
    const hour = 60 * 60 * 1000;
    // Used at once and 11 hours later: let in, never extended, no cookie sent again.
    for (const later of [0, 11 * hour]) {
      now = new Date(now.getTime() + later);
      const used = await browser('GET', '/api/me', { cookie });
      expect(used.status).toBe(200);
      expect(used.headers.get('Set-Cookie')).toBeNull();
    }
    const stored = await api.db
      .prepare('SELECT created_at, expires_at, short FROM sessions')
      .first<{ created_at: string; expires_at: string; short: number }>();
    expect(stored?.short).toBe(1);
    expect(Date.parse(stored?.expires_at ?? '') - Date.parse(stored?.created_at ?? '')).toBe(
      SHORT_SESSION_MS,
    );
    // 12 hours after the login it is over, however much it was used.
    now = new Date(now.getTime() + hour);
    expect((await browser('GET', '/api/me', { cookie })).status).toBe(401);
    expect(
      (await api.db.prepare('SELECT COUNT(*) AS n FROM sessions').first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it('«Чужой компьютер» on https: still Secure and __Host- prefixed, without Max-Age', async () => {
    await api.addStudent('petya');
    const url = 'https://schemes.example.com';
    const res = await browser('POST', '/api/login', {
      body: { login: 'petya', password: 'Password-petya-1', shortSession: true },
      url,
      origin: url,
    });
    expect(res.headers.get('Set-Cookie')).toMatch(
      /^__Host-ecde_session=[\w-]{40,}; Path=\/; HttpOnly; SameSite=Lax; Secure$/,
    );
    expect((await browser('GET', '/api/me', { cookie: cookieOf(res), url })).status).toBe(200);
  });

  it('a login without the choice, or with it off, is an ordinary session; a bad value is refused', async () => {
    await api.addStudent('petya');
    for (const shortSession of [undefined, false]) {
      const res = await browser('POST', '/api/login', {
        body: { login: 'petya', password: 'Password-petya-1', shortSession },
      });
      expect(res.headers.get('Set-Cookie')).toContain(`Max-Age=${30 * 86400}`);
    }
    const kinds = await api.db.prepare('SELECT short FROM sessions').all<{ short: number }>();
    expect(kinds.results.map((r) => r.short)).toEqual([0, 0]);
    const bad = await browser('POST', '/api/login', {
      body: { login: 'petya', password: 'Password-petya-1', shortSession: 'yes' },
    });
    expect(bad.status).toBe(400);
  });

  it('a request that changes something from another site is refused', async () => {
    await api.addStudent('petya');
    const cookie = cookieOf(await signIn('petya', 'Password-petya-1'));
    const res = await browser('POST', '/api/themes', {
      cookie,
      body: { id: 't1', name: 'Чужое' },
      origin: 'https://evil.example.com',
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'bad-origin' });
    const own = await browser('POST', '/api/themes', {
      cookie,
      body: { id: 't1', name: 'Своё' },
      origin: 'http://localhost',
    });
    expect(own.status).toBe(201);
  });

  it('own password: the current one is needed; other sessions end, this one stays', async () => {
    await api.addStudent('petya');
    const here = cookieOf(await signIn('petya', 'Password-petya-1'));
    const there = cookieOf(await signIn('petya', 'Password-petya-1'));
    const bad = await browser('POST', '/api/password', {
      cookie: here,
      body: { current: 'wrong', next: 'New-password-1' },
    });
    expect(bad.status).toBe(403);
    const short = await browser('POST', '/api/password', {
      cookie: here,
      body: { current: 'Password-petya-1', next: 'short' },
    });
    expect(short.status).toBe(400);
    const noDigit = await browser('POST', '/api/password', {
      cookie: here,
      body: { current: 'Password-petya-1', next: 'New-password' },
    });
    expect(noDigit.status).toBe(400);
    const ok = await browser('POST', '/api/password', {
      cookie: here,
      body: { current: 'Password-petya-1', next: 'New-password-1' },
    });
    expect(ok.status).toBe(204);
    expect((await browser('GET', '/api/me', { cookie: here })).status).toBe(200);
    expect((await browser('GET', '/api/me', { cookie: there })).status).toBe(401);
    expect((await signIn('petya', 'Password-petya-1')).status).toBe(401);
    expect((await signIn('petya', 'New-password-1')).status).toBe(200);
  });

  it('guessing the current password on an open session is limited as well', async () => {
    await api.addStudent('petya');
    const cookie = cookieOf(await signIn('petya', 'Password-petya-1'));
    for (let i = 0; i < MAX_FAILURES; i++) {
      const bad = await browser('POST', '/api/password', {
        cookie,
        body: { current: `guess-${i}`, next: 'New-password-1' },
      });
      expect(bad.status).toBe(403);
    }
    const locked = await browser('POST', '/api/password', {
      cookie,
      body: { current: 'Password-petya-1', next: 'New-password-1' },
    });
    expect(locked.status).toBe(429);
  });

  describe('accounts (admin)', () => {
    it('the admin creates a student: login in lower case, starter themes of its own', async () => {
      const { user } = await api.ok<{ user: Account }>(201, 'POST', '/api/users', {
        login: 'Masha.K',
        displayName: 'Маша',
        password: 'First-password-1',
      });
      expect(user).toMatchObject({
        login: 'masha.k',
        displayName: 'Маша',
        role: 'student',
        disabled: false,
        hasPassword: true,
      });
      api.as(user.id);
      const { themes } = await api.ok<{ themes: Theme[] }>(200, 'GET', '/api/themes');
      expect(themes.map((t) => t.name)).toEqual(STARTER_THEMES);
      expect(themes.map((t) => t.id)).not.toContain('theme-basics');
      api.as('author');
      const list = await api.ok<{ users: Account[] }>(200, 'GET', '/api/users');
      expect(list.users.map((u) => u.login)).toEqual(['author', 'masha.k']);
      expect(list.users[0]).toMatchObject({ role: 'admin', hasPassword: false });
    });

    it('a taken login (any case), a bad login, a weak password (ADR-043): refused', async () => {
      await api.addStudent('petya');
      const base = { displayName: 'X', password: 'First-password-1' };
      await api.ok(409, 'POST', '/api/users', { ...base, login: 'PETYA' });
      await api.ok(409, 'POST', '/api/users', { ...base, login: 'author' });
      await api.ok(400, 'POST', '/api/users', { ...base, login: 'с пробелом' });
      await api.ok(400, 'POST', '/api/users', { ...base, login: 'x' });
      for (const weak of ['short', 'first-password-1', 'FIRST-PASSWORD-1', 'First-password']) {
        await api.ok(400, 'POST', '/api/users', { ...base, login: 'vasya', password: weak });
      }
      await api.ok(400, 'POST', '/api/users', { ...base, login: 'vasya', displayName: ' ' });
    });

    it('a new password from the admin ends the student’s sessions', async () => {
      const id = await api.addStudent('petya');
      const cookie = cookieOf(await signIn('petya', 'Password-petya-1'));
      await api.ok(200, 'PATCH', `/api/users/${id}`, { password: 'Reset-password-1' });
      expect((await browser('GET', '/api/me', { cookie })).status).toBe(401);
      expect((await signIn('petya', 'Reset-password-1')).status).toBe(200);
    });

    it('a new password from the admin lifts the login lock, on every address (ADR-047)', async () => {
      const id = await api.addStudent('petya');
      for (let i = 0; i < MAX_FAILURES; i++) {
        expect((await signIn('Petya', 'wrong-password', '1.1.1.1')).status).toBe(401);
      }
      expect((await signIn('petya', 'wrong-password', '2.2.2.2')).status).toBe(401);
      expect((await signIn('petya', 'Password-petya-1', '1.1.1.1')).status).toBe(429);
      // Another student's failures are not the admin's to clear with this reset.
      await api.addStudent('masha');
      expect((await signIn('masha', 'wrong-password', '1.1.1.1')).status).toBe(401);
      await api.ok(200, 'PATCH', `/api/users/${id}`, { password: 'Reset-password-1' });
      expect((await signIn('petya', 'Reset-password-1', '1.1.1.1')).status).toBe(200);
      const left = await api.db
        .prepare('SELECT login FROM login_failures')
        .all<{ login: string }>();
      expect(left.results.map((r) => r.login)).toEqual(['masha']);
    });

    it('a new password from the admin lifts the lock on changing the password too', async () => {
      const id = await api.addStudent('petya');
      const cookie = cookieOf(await signIn('petya', 'Password-petya-1', '1.1.1.1'));
      for (let i = 0; i <= MAX_FAILURES; i++) {
        await browser('POST', '/api/password', {
          cookie,
          ip: '1.1.1.1',
          body: { current: `guess-${i}`, next: 'New-password-1' },
        });
      }
      await api.ok(200, 'PATCH', `/api/users/${id}`, { password: 'Reset-password-1' });
      const fresh = cookieOf(await signIn('petya', 'Reset-password-1', '1.1.1.1'));
      const changed = await browser('POST', '/api/password', {
        cookie: fresh,
        ip: '1.1.1.1',
        body: { current: 'Reset-password-1', next: 'New-password-1' },
      });
      expect(changed.status).toBe(204);
    });

    it('a blocked student cannot sign in and loses the open session; unblocking lets in again', async () => {
      const id = await api.addStudent('petya');
      const cookie = cookieOf(await signIn('petya', 'Password-petya-1'));
      const { user } = await api.ok<{ user: Account }>(200, 'PATCH', `/api/users/${id}`, {
        disabled: true,
      });
      expect(user.disabled).toBe(true);
      expect((await browser('GET', '/api/me', { cookie })).status).toBe(401);
      expect((await signIn('petya', 'Password-petya-1')).status).toBe(401);
      await api.ok(200, 'PATCH', `/api/users/${id}`, { disabled: false });
      expect((await signIn('petya', 'Password-petya-1')).status).toBe(200);
    });

    it('the admin sets their own first password here, later only with the current one', async () => {
      await api.ok(200, 'PATCH', '/api/users/author', { password: 'First-author-1' });
      // A session left open on a classroom computer: no takeover by a new password.
      const res = await api.ok<{ error: string }>(403, 'PATCH', '/api/users/author', {
        password: 'Taken-over-1',
      });
      expect(res.error).toBe('own-password');
      expect((await signIn('author', 'First-author-1')).status).toBe(200);
    });

    it('the admin cannot block their own account; renames work', async () => {
      await api.ok(400, 'PATCH', '/api/users/author', { disabled: true });
      const { user } = await api.ok<{ user: Account }>(200, 'PATCH', '/api/users/author', {
        displayName: 'Тарас',
      });
      expect(user.displayName).toBe('Тарас');
      await api.ok(404, 'PATCH', '/api/users/nobody', { displayName: 'X' });
    });

    it('a student may not see or change accounts', async () => {
      const id = await api.addStudent('petya');
      api.as(id);
      await api.ok(403, 'GET', '/api/users');
      await api.ok(403, 'POST', '/api/users', {
        login: 'vasya',
        displayName: 'Вася',
        password: 'First-password-1',
      });
      await api.ok(403, 'PATCH', '/api/users/author', { password: 'Taken-over-1' });
    });
  });
});

import { describe, expect, it } from 'vitest';
import { circuitDoc } from '../test-support/fixtures.ts';
import { ApiError, HttpApi } from './api.ts';

const meta = {
  id: 'p1',
  title: 'Мигалка',
  subtitle: '',
  themeId: null,
  sheetFormat: 'A5',
  orientation: 'landscape',
  lang: 'ru',
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z',
  revision: 1,
  visibility: 'shared',
};

const answering = (status: number, body: unknown) => {
  const calls: string[] = [];
  const api = new HttpApi(async (input, init) => {
    calls.push(`${init?.method ?? 'GET'} ${input}`);
    return Response.json(body, { status });
  });
  return { api, calls };
};

describe('HttpApi and accounts', () => {
  it('another user’s schematic is never handed to the editor and its cache', async () => {
    const body = { meta, body: { ...circuitDoc(), title: 'Мигалка' } };
    const { api } = answering(200, { ...body, owner: { id: 'u1', displayName: 'Петя' } });
    await expect(api.getDocument('p1')).rejects.toMatchObject({ status: 403, code: 'read-only' });
    const read = await api.readDocument('p1');
    expect(read.owner).toEqual({ id: 'u1', displayName: 'Петя' });
    const own = answering(200, body).api;
    expect((await own.getDocument('p1')).meta.visibility).toBe('shared');
  });

  it('every request names the user the page works for, once it is known', async () => {
    const seen: (string | null)[] = [];
    const api = new HttpApi(async (_input, init) => {
      seen.push(new Headers(init?.headers).get('X-ECDE-User'));
      return Response.json({ documents: [], themes: [] });
    });
    await api.listDocuments();
    api.userId = 'u1';
    await api.listDocuments();
    await api.setVisibility('p1', 'shared').catch(() => undefined);
    expect(seen).toEqual([null, 'u1', 'u1']);
  });

  it('a 401 tells the application to ask for the login; a failed login does not', async () => {
    const { api } = answering(401, { error: 'unauthorized' });
    let asked = 0;
    api.onUnauthorized = () => asked++;
    await expect(api.listDocuments()).rejects.toBeInstanceOf(ApiError);
    expect(asked).toBe(1);
    const failed = answering(401, { error: 'bad-login' });
    failed.api.onUnauthorized = () => asked++;
    await expect(failed.api.login('petya', 'x')).rejects.toMatchObject({ code: 'bad-login' });
    expect(asked).toBe(1);
  });

  it('a login says whether the computer is somebody else’s (ADR-047)', async () => {
    const sent: unknown[] = [];
    const user = { id: 'u1', login: 'petya', displayName: 'Петя', role: 'student' };
    let answer: Record<string, unknown> = { user };
    const api = new HttpApi(async (_input, init) => {
      if (init?.body) sent.push(JSON.parse(String(init.body)));
      return Response.json(answer);
    });
    // A server from before ADR-047 says nothing: an ordinary session.
    expect(await api.login('petya', 'x')).toEqual({ user, shortSession: false });
    answer = { user, shortSession: true };
    expect(await api.login('petya', 'x', true)).toEqual({ user, shortSession: true });
    expect(await api.me()).toEqual({ user, shortSession: true });
    expect(sent).toEqual([
      { login: 'petya', password: 'x', shortSession: false },
      { login: 'petya', password: 'x', shortSession: true },
    ]);
  });

  it('a cached meta from before accounts reads as private', async () => {
    const old: Record<string, unknown> = { ...meta };
    delete old.visibility;
    const { api } = answering(200, { documents: [old] });
    expect((await api.listDocuments())[0]?.visibility).toBe('private');
  });
});

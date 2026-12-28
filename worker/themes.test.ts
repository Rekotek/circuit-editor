import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DocMeta, Theme } from '../src/storage/contract.ts';
import { circuitDoc } from '../src/test-support/fixtures.ts';
import { CREATE, testApi, type TestApi } from './test-api.ts';

describe('themes API', () => {
  let api: TestApi;
  beforeAll(async () => {
    api = await testApi();
  });
  beforeEach(() => api.reset());
  afterAll(() => api.dispose());

  const names = async () =>
    (await api.ok<{ themes: Theme[] }>(200, 'GET', '/api/themes')).themes.map((t) => t.name);

  it('create, rename, delete', async () => {
    const { theme } = await api.ok<{ theme: Theme }>(201, 'POST', '/api/themes', {
      id: 't1',
      name: '  Датчики ',
    });
    expect(theme).toEqual({ id: 't1', name: 'Датчики', sort: 6 });
    expect(await names()).toEqual([
      'Основы',
      'Транзисторы',
      'Таймеры',
      'Логика',
      'Микроконтроллеры',
      'Датчики',
    ]);
    const renamed = await api.ok<{ theme: Theme }>(200, 'PATCH', '/api/themes/t1', {
      name: 'Sensori',
    });
    expect(renamed.theme).toEqual({ id: 't1', name: 'Sensori', sort: 6 });
    await api.ok(204, 'DELETE', '/api/themes/t1');
    await api.ok(204, 'DELETE', '/api/themes/t1');
    expect(await names()).not.toContain('Sensori');
    await api.ok(404, 'PATCH', '/api/themes/t1', { name: 'Снова' });
    await api.ok(404, 'PATCH', '/api/themes/nope', { name: 'Снова' });
  });

  it('order: the given ids first, in that order; unnamed themes keep theirs after them', async () => {
    const res = await api.ok<{ themes: Theme[] }>(200, 'PUT', '/api/themes', {
      order: ['theme-mcu', 'theme-basics', 'no-such-theme', 'theme-mcu'],
    });
    expect(res.themes.map((t) => t.name)).toEqual([
      'Микроконтроллеры',
      'Основы',
      'Транзисторы',
      'Таймеры',
      'Логика',
    ]);
    expect(res.themes.map((t) => t.sort)).toEqual([1, 2, 3, 4, 5]);
    expect(await names()).toEqual([
      'Микроконтроллеры',
      'Основы',
      'Транзисторы',
      'Таймеры',
      'Логика',
    ]);
    // A new theme still goes to the end; a deleted one does not come back.
    await api.ok(204, 'DELETE', '/api/themes/theme-timers');
    await api.ok(201, 'POST', '/api/themes', { id: 't1', name: 'Датчики' });
    await api.ok(200, 'PUT', '/api/themes', { order: ['t1', 'theme-timers'] });
    expect(await names()).toEqual([
      'Датчики',
      'Микроконтроллеры',
      'Основы',
      'Транзисторы',
      'Логика',
    ]);
    await api.ok(400, 'PUT', '/api/themes', { order: 'theme-mcu' });
  });

  it('a name is not empty and not repeated, whatever the case', async () => {
    await api.ok(400, 'POST', '/api/themes', { id: 't1', name: '   ' });
    const taken = await api.ok<{ error: string }>(409, 'POST', '/api/themes', {
      id: 't1',
      name: 'основы',
    });
    expect(taken.error).toBe('name-taken');
    await api.ok(409, 'PATCH', '/api/themes/theme-logic', { name: 'ТАЙМЕРЫ' });
    // The theme's own name in another case is a rename, not a clash.
    await api.ok(200, 'PATCH', '/api/themes/theme-logic', { name: 'ЛОГИКА' });
    await api.ok(409, 'POST', '/api/themes', { id: 'theme-basics', name: 'Новая' });
    // The name of a deleted theme is free again.
    await api.ok(204, 'DELETE', '/api/themes/theme-timers');
    await api.ok(201, 'POST', '/api/themes', { id: 't2', name: 'Таймеры' });
  });

  it('deleting a theme moves its documents to "no theme" without touching their revision', async () => {
    const body = circuitDoc();
    await api.ok(201, 'PUT', '/api/documents/d1', { body, themeId: 'theme-timers' }, CREATE);
    await api.ok(201, 'PUT', '/api/documents/d2', { body, themeId: 'theme-logic' }, CREATE);
    await api.ok(204, 'DELETE', '/api/themes/theme-timers');
    const { documents } = await api.ok<{ documents: DocMeta[] }>(200, 'GET', '/api/documents');
    const byId = Object.fromEntries(documents.map((d) => [d.id, d]));
    expect(byId.d1).toMatchObject({ themeId: null, revision: 1 });
    expect(byId.d2).toMatchObject({ themeId: 'theme-logic', revision: 1 });
  });
});

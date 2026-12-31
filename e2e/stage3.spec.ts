import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { netsOf } from '../src/model/connectivity.ts';
import type { Backup, DocMeta, Theme } from '../src/storage/contract.ts';
import { circuitDoc, stage2Doc } from '../src/test-support/fixtures.ts';
import { ui } from '../src/ui/strings.ts';
import '../src/ui/editor/debug-hook.ts';
import {
  createOnServer,
  docId,
  expectFocusKept,
  getDoc,
  open,
  openDoc,
  place,
  ready,
  serverDoc,
  uniqueId,
  watchErrors,
} from './helpers.ts';

const OUT = 'test-results/stage3';
mkdirSync(OUT, { recursive: true });

const L = ui.library;
const save = ui.editor.save;

/**
 * The files of one browser run in parallel on that browser's database: every test marks its
 * documents with its own word and looks only at the rows the search for that word shows.
 */
const mark = (): string => uniqueId('тест').replaceAll('-', '');

const status = (page: Page) => page.getByTestId('save-status');
const rows = (page: Page) => page.getByTestId('doc-row');
const titles = (page: Page) => page.getByTestId('doc-open').allTextContents();
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });

/** An action of the «⋯» menu of the row with this title (the first row when there is one). */
async function rowItem(page: Page, testId: string, title?: string) {
  const r = title === undefined ? rows(page).first() : row(page, title);
  await r.getByTestId('doc-menu').click();
  return page.getByRole('menu').getByTestId(testId);
}
const themeItem = (page: Page, value: string) =>
  page.locator(`[data-testid="theme-nav-item"][data-theme="${value}"]`);
const moveTo = (themeId: string) => `[data-testid="doc-move"][data-theme-id="${themeId}"]`;

async function library(page: Page, search = ''): Promise<void> {
  await page.goto(`/${search}`);
  await expect(page.getByTestId('library')).toBeVisible();
}

async function searchFor(page: Page, text: string): Promise<void> {
  await page.getByTestId('library-search').fill(text);
}

const listOnServer = async (page: Page): Promise<DocMeta[]> =>
  ((await (await page.request.get('/api/documents')).json()) as { documents: DocMeta[] }).documents;

const themesOnServer = async (page: Page): Promise<Theme[]> =>
  ((await (await page.request.get('/api/themes')).json()) as { themes: Theme[] }).themes;

async function setTitle(page: Page, title: string): Promise<void> {
  await page.getByTestId('title-input').fill(title);
  await page.getByTestId('title-input').press('Enter');
}

/**
 * The server has the new title and the page knows it. «Сохранено» alone may be left from the
 * save before: the status is repainted a moment after Enter.
 */
async function titleSaved(page: Page, id: string, title: string): Promise<void> {
  await expect.poll(async () => (await serverDoc(page, id)).body.title).toBe(title);
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
}

test('a new schematic is saved on the server, listed after a reload and opens as it was', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  const m = mark();
  await open(page);
  await expect(status(page)).toHaveText(save.saved);
  await setTitle(page, `Мигалка ${m}`);
  await place(page, 'lamp', { x: 10000, y: 7500 });
  // «Сохранено» comes only after the server's answer.
  await expect(status(page)).toHaveText(save.saving);
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  const id = await docId(page);
  const before = await getDoc(page);
  const saved = await serverDoc(page, id);
  expect(saved.body).toEqual(before);

  await page.getByTestId('to-library').click();
  await expect(page.getByTestId('library')).toBeVisible();
  await page.reload();
  await searchFor(page, m);
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, `Мигалка ${m}`)).toContainText('A5 альбомный');
  await expect(row(page, `Мигалка ${m}`)).toContainText('русский');
  await page.screenshot({ path: `${OUT}/library-${browserName}.png` });

  await page.getByTestId('doc-open').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  expect(await getDoc(page)).toEqual(before);
  expect(page.url()).toContain(`/d/${id}`);
  // Opening does not change the date or the revision (SPEC §2.1).
  expect((await serverDoc(page, id)).meta).toEqual(saved.meta);
  expect(errors).toEqual([]);
});

test('search with Latvian letters, theme filter and both sortings survive a reload', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const m = mark();
  const make = (title: string, more: { subtitle?: string; themeId?: string } = {}) =>
    createOnServer(
      page,
      { ...circuitDoc(), title, subtitle: more.subtitle ?? '' },
      { themeId: more.themeId },
    );
  // Created in an order that is neither alphabetical nor its reverse: the two sortings differ.
  const created = [`Šalle ${m}`, `Cits ${m}`, `Zebra ${m}`, `Čiekurs ${m}`, `Sals ${m}`];
  const more = [
    { themeId: 'theme-timers' },
    {},
    { themeId: 'theme-basics' },
    {},
    { themeId: 'theme-timers', subtitle: 'Ķēde ar diodi' },
  ];
  for (const [i, title] of created.entries()) {
    await make(title, more[i]);
    // Server dates have millisecond precision: keep the five apart.
    await page.waitForTimeout(5);
  }

  await library(page);
  await searchFor(page, m);
  // Default: the latest change first.
  await expect.poll(() => titles(page)).toEqual([...created].reverse());

  await page.getByTestId('library-sort').selectOption('title');
  const byTitle = [`Cits ${m}`, `Čiekurs ${m}`, `Sals ${m}`, `Šalle ${m}`, `Zebra ${m}`];
  expect(await titles(page)).toEqual(byTitle);
  await page.reload();
  await expect(page.getByTestId('library-search')).toHaveValue(m);
  await expect(page.getByTestId('library-sort')).toHaveValue('title');
  expect(await titles(page)).toEqual(byTitle);

  // Latvian letters, any case; the subtitle is searched too.
  await searchFor(page, `šalle ${m}`);
  expect(await titles(page)).toEqual([`Šalle ${m}`]);
  await searchFor(page, 'ĶĒDE AR');
  await expect(row(page, `Sals ${m}`)).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId('library-search')).toHaveValue('ĶĒDE AR');
  await expect(row(page, `Sals ${m}`)).toHaveCount(1);

  // The theme filter combines with the search; the name of a theme is searched as well.
  await searchFor(page, m);
  await themeItem(page, 'theme-timers').click();
  expect(await titles(page)).toEqual([`Sals ${m}`, `Šalle ${m}`]);
  await page.reload();
  await expect(themeItem(page, 'theme-timers')).toHaveAttribute('aria-current', 'page');
  expect(await titles(page)).toEqual([`Sals ${m}`, `Šalle ${m}`]);
  await themeItem(page, '-').click();
  expect(await titles(page)).toEqual([`Cits ${m}`, `Čiekurs ${m}`]);
  await themeItem(page, '').click();
  await searchFor(page, 'таймеры');
  await expect(row(page, `Šalle ${m}`)).toHaveCount(1);
  await expect(row(page, `Zebra ${m}`)).toHaveCount(0);

  await searchFor(page, `нет такой схемы ${m}`);
  await expect(page.getByTestId('library-empty')).toHaveText(L.nothingFound);
  expect(errors).toEqual([]);
});

test('rename, duplicate, move to a theme, delete with a confirmation', async ({ page }) => {
  const errors = watchErrors(page);
  const m = mark();
  const id = await createOnServer(page, { ...circuitDoc(), title: `Цепь ${m}` });
  await library(page);
  await searchFor(page, m);

  // Rename: an empty title is refused in the dialog; the new one is the document's title.
  await (await rowItem(page, 'doc-rename')).click();
  await page.getByTestId('prompt-input').fill('   ');
  await page.getByTestId('prompt-ok').click();
  await expect(page.getByRole('alert')).toHaveText(L.errors.titleEmpty);
  // Esc closes the dialog also after a refusal, when the focus has left the button.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prompt-dialog')).toHaveCount(0);
  await expect(row(page, `Цепь ${m}`)).toHaveCount(1);
  await (await rowItem(page, 'doc-rename')).click();
  await page.getByTestId('prompt-input').fill(`Лампа ${m}`);
  await page.getByTestId('prompt-input').press('Enter');
  await expect(row(page, `Лампа ${m}`)).toHaveCount(1);
  const renamed = await serverDoc(page, id);
  expect(renamed.body.title).toBe(`Лампа ${m}`);
  expect(renamed.meta.revision).toBe(2);

  // Move to a theme: no new revision.
  await rows(page).first().getByTestId('doc-menu').click();
  await page.locator(moveTo('theme-logic')).click();
  await expect(page.getByTestId('doc-theme')).toHaveText('Логика');
  await rows(page).first().getByTestId('doc-menu').click();
  await expect(page.locator(moveTo('theme-logic'))).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await serverDoc(page, id)).meta.themeId).toBe('theme-logic');
  expect((await serverDoc(page, id)).meta.revision).toBe(2);

  // Duplicate: a second schematic with the same content and theme.
  await (await rowItem(page, 'doc-duplicate')).click();
  await expect(rows(page)).toHaveCount(2);
  const copy = (await listOnServer(page)).find((d) => d.title === L.copyOf(`Лампа ${m}`))!;
  expect(copy).toMatchObject({ themeId: 'theme-logic', revision: 1 });
  expect(netsOf((await serverDoc(page, copy.id)).body)).toEqual(netsOf(renamed.body));

  // Delete asks first; «Отмена» keeps the schematic.
  await (await rowItem(page, 'doc-delete', L.copyOf(`Лампа ${m}`))).click();
  await expect(page.getByTestId('confirm-dialog')).toContainText(L.copyOf(`Лампа ${m}`));
  await page.getByTestId('confirm-cancel').click();
  await expect(rows(page)).toHaveCount(2);
  await (await rowItem(page, 'doc-delete', L.copyOf(`Лампа ${m}`))).click();
  await page.getByTestId('confirm-ok').click();
  await expect(rows(page)).toHaveCount(1);
  expect((await page.request.get(`/api/documents/${copy.id}`)).status()).toBe(404);
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, `Лампа ${m}`)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('the theme is chosen on the sheet panel of the editor: no new revision, the list shows it', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const m = mark();
  await open(page);
  await setTitle(page, `Тест ${m}`);
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  const id = await docId(page);
  const select = page.getByTestId('theme-select');
  await expect(select).toBeEnabled();
  await expect(select).toHaveValue('');
  const revision = (await serverDoc(page, id)).meta.revision;

  await select.selectOption('theme-basics');
  await expect.poll(async () => (await serverDoc(page, id)).meta.themeId).toBe('theme-basics');
  expect((await serverDoc(page, id)).meta.revision).toBe(revision);
  // Not an edit of the drawing: undo takes back the title, not the theme.
  await page.getByTestId('undo').click();
  await expect(select).toHaveValue('theme-basics');
  await page.getByTestId('redo').click();
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });

  // A click on the empty sheet rebuilds the panel: the choice is still there.
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await page.keyboard.press('Escape');
  await expect(select).toHaveValue('theme-basics');

  await page.reload();
  await ready(page);
  await expect(page.getByTestId('theme-select')).toHaveValue('theme-basics');
  await page.getByTestId('to-library').click();
  await searchFor(page, m);
  await expect(row(page, `Тест ${m}`).getByTestId('doc-theme')).toHaveText('Основы');

  // Back to «Без темы».
  await row(page, `Тест ${m}`).getByTestId('doc-open').click();
  await ready(page);
  await page.getByTestId('theme-select').selectOption('');
  await expect.poll(async () => (await serverDoc(page, id)).meta.themeId).toBeNull();
  expect(errors).toEqual([]);
});

test('the theme field without a connection is off and says why, and comes back with it', async ({
  page,
}) => {
  const m = mark();
  await open(page);
  await setTitle(page, `Тема без сети ${m}`);
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  await page.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await page.reload();
  await ready(page);
  await expect(page.getByTestId('theme-select')).toBeDisabled();
  await expect(page.getByTestId('properties')).toContainText(ui.editor.themeOffline);
  // The connection is back: the field is on again without a reload.
  await page.unroute('**/api/**');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByTestId('theme-select')).toBeEnabled();
  await expect(page.getByTestId('properties')).not.toContainText(ui.editor.themeOffline);
});

test('themes in the panel: add, refuse a repeated name, order, rename, delete — its schematics go to «Без темы»', async ({
  page,
}) => {
  const m = mark();
  const name = `Датчики ${m}`;
  await library(page);
  // There is one place for themes: the panel on the left.
  await expect(page.getByTestId('themes-open')).toHaveCount(0);
  await page.getByTestId('theme-add').click();
  await page.getByTestId('theme-new-name').fill(name);
  await page.getByTestId('theme-new-name').press('Enter');
  await expect(page.getByTestId(`theme-row-${name}`)).toBeVisible();
  await expect(page.getByTestId('theme-new-name')).toHaveCount(0);
  const theme = (await themesOnServer(page)).find((t) => t.name === name)!;

  await page.getByTestId('theme-add').click();
  await page.getByTestId('theme-new-name').fill(name.toUpperCase());
  await page.getByTestId('theme-new-name').press('Enter');
  await expect(page.getByTestId('theme-error')).toHaveText(L.errors.nameTaken);
  await expect(page.getByTestId('library-error')).toHaveCount(0);
  // Esc drops the field without saving; the error goes with it.
  await page.getByTestId('theme-new-name').press('Escape');
  await expect(page.getByTestId('theme-new-name')).toHaveCount(0);
  await expect(page.getByTestId('theme-error')).toHaveCount(0);
  expect((await themesOnServer(page)).filter((t) => t.name === name.toUpperCase())).toEqual([]);

  // Order: the new theme goes up two places; the panel follows.
  const rowOf = (n: string) => page.getByTestId(`theme-row-${n}`);
  const pick = async (n: string, item: string) => {
    await rowOf(n).getByTestId('theme-menu').click();
    await rowOf(n).getByTestId(item).click();
  };
  const order = async () => (await themesOnServer(page)).map((t) => t.name);
  const start = await order();
  expect(start.at(-1)).toBe(name);
  await rowOf(name).getByTestId('theme-menu').click();
  await expect(rowOf(name).getByTestId('theme-down')).toBeDisabled();
  await page.keyboard.press('Escape');
  await pick(name, 'theme-up');
  await expect.poll(order).toEqual([...start.slice(0, -2), name, start.at(-2)]);
  await pick(name, 'theme-up');
  const moved = [...start.slice(0, -3), name, start.at(-3), start.at(-2)];
  await expect.poll(order).toEqual(moved);
  const navNames = () =>
    page.getByTestId('theme-nav').locator('[data-testid="theme-nav-item"] .name').allTextContents();
  await expect.poll(navNames).toEqual([L.allDocs, ...moved, L.noTheme]);
  await pick(name, 'theme-down');
  await expect.poll(order).toEqual([...start.slice(0, -2), name, start.at(-2)]);

  const renamed = `Sensori ${m}`;
  await pick(name, 'theme-rename');
  await expect(page.getByTestId('theme-rename-field')).toBeFocused();
  await page.getByTestId('theme-rename-field').fill(renamed);
  await page.getByTestId('theme-rename-field').press('Enter');
  await expect(rowOf(renamed)).toBeVisible();
  await expect
    .poll(async () => (await themesOnServer(page)).find((t) => t.id === theme.id)?.name)
    .toBe(renamed);

  const id = await createOnServer(
    page,
    { ...circuitDoc(), title: `Схема ${m}` },
    { themeId: theme.id },
  );
  await page.reload();
  await themeItem(page, theme.id).click();
  expect(await titles(page)).toEqual([`Схема ${m}`]);

  await pick(renamed, 'theme-delete');
  await expect(page.getByTestId('confirm-dialog')).toContainText(L.deleteThemeText(renamed, 1));
  await page.getByTestId('confirm-ok').click();
  await expect(rowOf(renamed)).toHaveCount(0);
  expect((await serverDoc(page, id)).meta).toMatchObject({ themeId: null, revision: 1 });
  // The filter by the theme that is gone shows the whole list again.
  await searchFor(page, m);
  await expect(row(page, `Схема ${m}`).getByTestId('doc-theme')).toHaveText('');
});

// Every test that adds a theme lives in this file: the tests of one file run one after
// another, and the order of themes is common to the browser's database.
test('a theme with a long name: the name is cut, the count stays visible; «⋯» in its place', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const id = uniqueId('theme');
  // The id first: cut to 40 characters, the name stays unique in the run.
  const name = `${id} очень длинное название темы`.padEnd(40, 'я').slice(0, 40);
  const res = await page.request.post('/api/themes', { data: { id, name } });
  expect(res.ok(), await res.text()).toBe(true);
  try {
    await page.goto('/');
    const item = page.locator(`[data-testid="theme-nav-item"][data-theme="${id}"]`);
    const label = item.locator('.name');
    await expect(label).toHaveText(name);
    expect(await label.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
    await expect(item.locator('.count')).toBeVisible();
    await expect(item.locator('.count')).toHaveText('0');

    // «⋯» takes the place of the count on hover and by the keyboard, and only then.
    const row = page.getByTestId(`theme-row-${name}`);
    const button = row.getByTestId('theme-menu');
    const count = item.locator('.count');
    // The opacity the eye sees: the button's own times that of each box around it.
    const opacity = () =>
      button.evaluate((e) => {
        let o = 1;
        for (let n: Element | null = e; n; n = n.parentElement) {
          o *= Number(getComputedStyle(n).opacity);
        }
        return String(o);
      });
    const away = () => page.getByRole('heading', { level: 1 }).hover();
    await expect.poll(opacity).toBe('0');
    await row.hover();
    await expect.poll(opacity).toBe('1');
    await expect(count).toBeHidden();

    // A choice by the mouse: the dialog gives the focus back to «⋯», yet once the mouse
    // leaves, the row looks as before.
    await button.click();
    await row.getByTestId('theme-delete').click();
    await page.getByTestId('confirm-cancel').click();
    await expect(button).toBeFocused();
    await away();
    await expect.poll(opacity).toBe('0');
    await expect(count).toBeVisible();

    // The keyboard: Esc closes the menu onto its button, which stays in sight.
    await button.click();
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await away();
    await expect.poll(opacity).toBe('1');
    await expect(count).toBeHidden();
  } finally {
    await page.request.delete(`/api/themes/${id}`);
  }
  expect(errors).toEqual([]);
});

test('no connection: «только на этом компьютере», then the change is sent', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const m = mark();
  await open(page);
  await setTitle(page, `Без сети ${m}`);
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  const id = await docId(page);

  await page.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await expect(status(page)).toHaveText(save.offline, { timeout: 5000 });
  // More edits without a connection keep the honest status.
  await place(page, 'resistor', { x: 5000, y: 5000 });
  await expect(status(page)).toHaveText(save.offline);
  const local = await getDoc(page);
  expect(local.parts).toHaveLength(2);

  // Reload without a connection: the document opens from this computer, with both parts.
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  expect(await getDoc(page)).toEqual(local);
  await expect(status(page)).toHaveText(save.offline, { timeout: 5000 });
  expect((await serverDoc(page, id)).body.parts).toHaveLength(0);

  // The list without a connection: what is on this computer, and a message.
  await page.getByTestId('to-library').click();
  await expect(page.getByTestId('library-offline')).toBeVisible();
  // Without the server the themes are unknown: no «Без темы» that would count every schematic.
  await expect(themeItem(page, '-')).toHaveCount(0);
  await expect(row(page, `Без сети ${m}`)).toHaveCount(1);
  await expect(await rowItem(page, 'doc-delete', `Без сети ${m}`)).toBeDisabled();
  await expect(page.getByRole('menu').getByTestId('doc-rename')).toBeDisabled();
  await page.keyboard.press('Escape');
  await row(page, `Без сети ${m}`).getByTestId('doc-open').click();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);

  // The connection is back: the browser says so, the change goes out.
  await page.unroute('**/api/**');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  expect((await serverDoc(page, id)).body).toEqual(local);
  expect(errors).toEqual([]);
});

test('a change left unsent when the tab was closed goes out at the next start', async ({
  page,
}) => {
  const m = mark();
  await open(page);
  await setTitle(page, `Закрыли вкладку ${m}`);
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  const id = await docId(page);
  await page.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await expect(status(page)).toHaveText(save.offline, { timeout: 5000 });
  await page.goto('about:blank');
  await page.unroute('**/api/**');
  // The list page sends what waits before it shows the list.
  await library(page);
  await searchFor(page, m);
  await expect(rows(page)).toHaveCount(1);
  expect((await serverDoc(page, id)).body.parts).toHaveLength(1);
});

test('conflict: a stale revision is saved as a copy, the server copy is not overwritten', async ({
  page,
  browserName,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const m = mark();
  await open(page);
  await setTitle(page, `Общая ${m}`);
  const id = await docId(page);
  await titleSaved(page, id, `Общая ${m}`);

  // The other computer saves its change first.
  const theirs = await serverDoc(page, id);
  const other = await page.request.put(`/api/documents/${id}`, {
    headers: { 'If-Match': String(theirs.meta.revision) },
    data: { body: { ...theirs.body, subtitle: 'Правка с другого компьютера' } },
  });
  expect(other.status()).toBe(200);

  await place(page, 'lamp', { x: 10000, y: 7500 });
  await expect(page.getByTestId('conflict-notice')).toContainText(save.conflict, { timeout: 5000 });
  const copyId = await docId(page);
  expect(copyId).not.toBe(id);
  expect(page.url()).toContain(`/d/${copyId}`);
  await page.screenshot({ path: `${OUT}/conflict-${browserName}.png` });
  const copyTitle = (await getDoc(page)).title;
  expect(copyTitle).toMatch(new RegExp(`^Общая ${m} \\(копия, \\d{2}\\.\\d{2}\\.\\d{4}\\)$`));
  await expect(page.getByTestId('doc-title')).toHaveText(copyTitle);

  // Work goes on in the copy and is saved there.
  await page.getByTestId('conflict-dismiss').click();
  await place(page, 'resistor', { x: 5000, y: 5000 });
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  const mine = await serverDoc(page, copyId);
  expect(mine.body).toEqual(await getDoc(page));
  expect(mine.body.parts).toHaveLength(2);

  // The original is exactly what the other computer saved.
  const original = await serverDoc(page, id);
  expect(original.body).toEqual({ ...theirs.body, subtitle: 'Правка с другого компьютера' });
  expect(original.meta.revision).toBe(theirs.meta.revision + 1);

  await page.getByTestId('to-library').click();
  await searchFor(page, m);
  await expect(rows(page)).toHaveCount(2);
  // Without a reload: the original opens as the server has it, and an edit goes to it, not to the copy.
  await row(page, `Общая ${m}`).filter({ hasNotText: 'копия' }).getByTestId('doc-open').click();
  await ready(page);
  expect(await docId(page)).toBe(id);
  expect(await getDoc(page)).toEqual(original.body);
  await place(page, 'ground', { x: 7500, y: 9250 });
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  await expect(page.getByTestId('conflict-notice')).toHaveCount(0);
  expect((await serverDoc(page, id)).body.parts.map((p) => p.symbol)).toEqual(['ground']);
  expect(await serverDoc(page, copyId)).toEqual(mine);

  // The copy survives a reload under its own address.
  await openDoc(page, copyId);
  expect((await getDoc(page)).parts).toHaveLength(2);
  expect(errors).toEqual([]);
});

/** An open schematic with a lamp placed here, after the other computer saved a subtitle. */
async function makeConflict(page: Page, m: string): Promise<{ id: string; copyId: string }> {
  await open(page);
  await setTitle(page, `Выбор ${m}`);
  const id = await docId(page);
  await titleSaved(page, id, `Выбор ${m}`);
  const theirs = await serverDoc(page, id);
  await page.request.put(`/api/documents/${id}`, {
    headers: { 'If-Match': String(theirs.meta.revision) },
    data: { body: { ...theirs.body, subtitle: 'Правка с другого компьютера' } },
  });
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await expect(page.getByTestId('conflict-notice')).toBeVisible({ timeout: 5000 });
  return { id, copyId: await docId(page) };
}

test('conflict, «Заменить моим вариантом»: the server takes my version, the copy is gone', async ({
  page,
  browserName,
}) => {
  const m = mark();
  const { id, copyId } = await makeConflict(page, m);
  await page.screenshot({ path: `${OUT}/conflict-choice-${browserName}.png` });
  // The dialog waits for the decision: keys do not reach the editor behind it.
  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyW');
  await expect(page.getByTestId('conflict-notice')).toBeVisible();
  await expectFocusKept(page, page.getByTestId('conflict-notice'));

  await page.getByTestId('conflict-mine').click();
  await expect(page.getByTestId('conflict-notice')).toHaveCount(0);
  await ready(page);
  expect(await docId(page)).toBe(id);
  expect(page.url()).toContain(`/d/${id}`);
  const mine = await serverDoc(page, id);
  expect(mine.body).toMatchObject({ title: `Выбор ${m}`, subtitle: '' });
  expect(mine.body.parts.map((p) => p.symbol)).toEqual(['lamp']);
  expect(await getDoc(page)).toEqual(mine.body);
  expect((await page.request.get(`/api/documents/${copyId}`)).status()).toBe(404);
  expect((await listOnServer(page)).filter((d) => d.title.includes(m))).toHaveLength(1);
  // Work goes on in the original.
  await place(page, 'resistor', { x: 5000, y: 5000 });
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  expect((await serverDoc(page, id)).body.parts).toHaveLength(2);
});

test('conflict, «Взять вариант с сервера»: the server version opens, my copy is gone', async ({
  page,
}) => {
  const m = mark();
  const { id, copyId } = await makeConflict(page, m);
  const before = await serverDoc(page, id);
  await page.getByTestId('conflict-theirs').click();
  await expect(page.getByTestId('conflict-notice')).toHaveCount(0);
  await ready(page);
  expect(await docId(page)).toBe(id);
  expect(await getDoc(page)).toEqual(before.body);
  expect((await getDoc(page)).subtitle).toBe('Правка с другого компьютера');
  expect(await serverDoc(page, id)).toEqual(before);
  expect((await page.request.get(`/api/documents/${copyId}`)).status()).toBe(404);
  expect((await listOnServer(page)).filter((d) => d.title.includes(m))).toHaveLength(1);
});

test('conflict choice when the original was deleted meanwhile: refused, the copy stays', async ({
  page,
}) => {
  const m = mark();
  const { id, copyId } = await makeConflict(page, m);
  await page.request.delete(`/api/documents/${id}`);
  await page.getByTestId('conflict-theirs').click();
  await expect(page.getByTestId('conflict-error')).toHaveText(ui.editor.conflictOriginalGone);
  await page.getByTestId('conflict-mine').click();
  await expect(page.getByTestId('conflict-error')).toHaveText(ui.editor.conflictOriginalGone);
  expect((await serverDoc(page, copyId)).body.parts).toHaveLength(1);
  await page.getByTestId('conflict-dismiss').click();
  await expect(page.getByTestId('conflict-notice')).toHaveCount(0);
});

test("one schematic in two tabs: the tab with the stale copy gets a conflict, the other tab's save stays", async ({
  page,
  context,
}) => {
  const m = mark();
  await open(page);
  await setTitle(page, `Две вкладки ${m}`);
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  const id = await docId(page);

  // The second tab shares IndexedDB with the first one.
  const second = await context.newPage();
  await openDoc(second, id);
  await place(second, 'lamp', { x: 10000, y: 7500 });
  await expect(status(second)).toHaveText(save.saved, { timeout: 5000 });
  const fromSecond = await serverDoc(page, id);
  expect(fromSecond.body.parts.map((p) => p.symbol)).toEqual(['lamp']);

  // The first tab still shows the document without the lamp and edits it.
  await page.bringToFront();
  await place(page, 'resistor', { x: 5000, y: 5000 });
  await expect(page.getByTestId('conflict-notice')).toBeVisible({ timeout: 5000 });
  expect(await serverDoc(page, id)).toEqual(fromSecond);
  const copy = await serverDoc(page, await docId(page));
  expect(copy.body.parts.map((p) => p.symbol)).toEqual(['resistor']);
});

test('one schematic changed in two tabs before anything is sent: both changes are kept', async ({
  page,
  context,
}) => {
  const m = mark();
  await open(page);
  await setTitle(page, `Обе правки ${m}`);
  const id = await docId(page);
  await titleSaved(page, id, `Обе правки ${m}`);
  const second = await context.newPage();
  await openDoc(second, id);

  // Nothing reaches the server: both changes meet in IndexedDB.
  await context.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await place(second, 'lamp', { x: 10000, y: 7500 });
  await expect(status(second)).toHaveText(save.offline, { timeout: 5000 });
  await page.bringToFront();
  await place(page, 'resistor', { x: 5000, y: 5000 });
  await expect(page.getByTestId('conflict-notice')).toBeVisible({ timeout: 5000 });
  const copyId = await docId(page);
  expect(copyId).not.toBe(id);
  await page.getByTestId('conflict-dismiss').click();

  await context.unroute('**/api/**');
  const symbols = async (doc: string) => {
    const r = await page.request.get(`/api/documents/${doc}`);
    if (!r.ok()) return null;
    const { body } = (await r.json()) as { body: { parts: { symbol: string }[] } };
    return body.parts.map((p) => p.symbol);
  };
  await expect.poll(() => symbols(id), { timeout: 15000 }).toEqual(['lamp']);
  await expect.poll(() => symbols(copyId), { timeout: 15000 }).toEqual(['resistor']);
  await expect(second.getByTestId('conflict-notice')).toHaveCount(0);
  expect((await listOnServer(page)).filter((d) => d.title.includes(m))).toHaveLength(2);
});

test('a conflict found after the editor was left is reported on the list page', async ({
  page,
}) => {
  const m = mark();
  await open(page);
  await setTitle(page, `Ушли из редактора ${m}`);
  const id = await docId(page);
  await titleSaved(page, id, `Ушли из редактора ${m}`);
  const theirs = await serverDoc(page, id);
  await page.request.put(`/api/documents/${id}`, {
    headers: { 'If-Match': String(theirs.meta.revision) },
    data: { body: { ...theirs.body, subtitle: 'Чужая правка' } },
  });
  // Edit and leave at once: the save happens after the editor is gone.
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await page.getByTestId('to-library').click();
  await expect(page.getByTestId('library-away')).toContainText(`Ушли из редактора ${m} (копия`);
  await searchFor(page, m);
  await expect(rows(page)).toHaveCount(2);
  expect((await serverDoc(page, id)).body.subtitle).toBe('Чужая правка');
});

test('reload with an unsent change after the server copy moved on: the conflict is shown', async ({
  page,
  browserName,
}) => {
  const m = mark();
  await open(page);
  await setTitle(page, `Перезагрузка ${m}`);
  const id = await docId(page);
  await titleSaved(page, id, `Перезагрузка ${m}`);
  const theirs = await serverDoc(page, id);

  await page.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await expect(status(page)).toHaveText(save.offline, { timeout: 5000 });
  await page.screenshot({ path: `${OUT}/offline-${browserName}.png` });
  // Meanwhile the other computer saves.
  await page.request.put(`/api/documents/${id}`, {
    headers: { 'If-Match': String(theirs.meta.revision) },
    data: { body: { ...theirs.body, subtitle: 'Чужая правка' } },
  });
  await page.unroute('**/api/**');
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);

  await expect(page.getByTestId('conflict-notice')).toBeVisible({ timeout: 5000 });
  const copyId = await docId(page);
  expect(copyId).not.toBe(id);
  expect(page.url()).toContain(`/d/${copyId}`);
  const title = (await getDoc(page)).title;
  expect(title).toContain(`Перезагрузка ${m} (копия`);
  // «Оставить обе»: the next edit goes to the copy and keeps its title.
  await page.getByTestId('conflict-dismiss').click();
  await place(page, 'resistor', { x: 5000, y: 5000 });
  await expect(status(page)).toHaveText(save.saved, { timeout: 5000 });
  const copy = await serverDoc(page, copyId);
  expect(copy.body.title).toBe(title);
  expect(copy.body.parts).toHaveLength(2);
  expect((await serverDoc(page, id)).body).toMatchObject({ subtitle: 'Чужая правка', parts: [] });
  expect((await listOnServer(page)).filter((d) => d.title.includes(m))).toHaveLength(2);
});

test('the draft kept by the earlier version of the application (IndexedDB version 1) is adopted', async ({
  page,
}) => {
  const m = mark();
  // The bench page does not open the cache: the database can be put back to what stage 2 left.
  await page.goto('/lab');
  await page.evaluate(
    (draft) =>
      new Promise<void>((resolve, reject) => {
        const del = indexedDB.deleteDatabase('ecde');
        del.onerror = () => reject(del.error);
        del.onblocked = () => reject(new Error('database is open'));
        del.onsuccess = () => {
          const req = indexedDB.open('ecde', 1);
          req.onupgradeneeded = () => req.result.createObjectStore('drafts');
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const tx = req.result.transaction('drafts', 'readwrite');
            tx.objectStore('drafts').put(draft, 'current');
            tx.oncomplete = () => {
              req.result.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        };
      }),
    { ...circuitDoc(), title: `Черновик этапа 2 ${m}` },
  );
  await library(page);
  await expect(page.getByTestId('library-notice')).toHaveText(L.draftAdopted);
  await searchFor(page, m);
  await expect(rows(page)).toHaveCount(1);
  await page.getByTestId('doc-open').click();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  expect((await getDoc(page)).parts).toHaveLength(circuitDoc().parts.length);
  await expect(status(page)).toHaveText(save.saved);
});

test('export of one schematic to JSON and import: the same schematic, nothing overwritten', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const m = mark();
  const source = { ...stage2Doc(), title: `Карточка ${m}`, lang: 'lv' as const };
  const id = await createOnServer(page, source);
  await library(page);
  await searchFor(page, m);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    rowItem(page, 'doc-export').then((item) => item.click()),
  ]);
  expect(download.suggestedFilename()).toBe(`Карточка ${m}.ecde.json`);
  const file = `${OUT}/${m}.ecde.json`;
  await download.saveAs(file);
  const exported = JSON.parse(readFileSync(file, 'utf8')) as {
    format: string;
    id: string;
    document: unknown;
  };
  expect(exported).toMatchObject({ format: 'ecde-document', version: 1, id });
  expect(exported.document).toEqual(source);

  // Import while the original exists: a second schematic under a new id.
  await page.getByTestId('doc-import-file').setInputFiles(file);
  await expect(page.getByTestId('library-notice')).toHaveText(L.imported(`Карточка ${m}`));
  await expect(rows(page)).toHaveCount(2);
  const imported = (await listOnServer(page)).filter(
    (d) => d.title === `Карточка ${m}` && d.id !== id,
  );
  expect(imported).toHaveLength(1);
  const copy = await serverDoc(page, imported[0]!.id);
  expect(copy.body).toEqual(source);
  expect(netsOf(copy.body)).toEqual(netsOf(source));
  expect((await serverDoc(page, id)).meta.revision).toBe(1);

  // A file that is not a schematic changes nothing and says why.
  const bad = `${OUT}/${m}-bad.json`;
  writeFileSync(bad, '{"format": "ecde-docu');
  await page.getByTestId('doc-import-file').setInputFiles(bad);
  await expect(page.getByTestId('library-error')).toHaveText(L.errors.notJson);
  writeFileSync(bad, JSON.stringify({ ...exported, document: { schema: 2, title: 'обрезано' } }));
  await page.getByTestId('doc-import-file').setInputFiles(bad);
  await expect(page.getByTestId('library-error')).toHaveText(L.errors.badDocument);
  await expect(rows(page)).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('backup of everything and restore from the file', async ({ page }) => {
  const m = mark();
  const id = await createOnServer(
    page,
    { ...circuitDoc(), title: `В копии ${m}` },
    { themeId: 'theme-mcu' },
  );
  await library(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByTestId('library-files')
      .click()
      .then(() => page.getByTestId('backup').click()),
  ]);
  expect(download.suggestedFilename()).toMatch(/^ECDE резервная копия \d{4}-\d{2}-\d{2}\.json$/);
  const file = `${OUT}/${m}-backup.json`;
  await download.saveAs(file);
  const backup = JSON.parse(readFileSync(file, 'utf8')) as Backup;
  expect(backup.documents.find((d) => d.id === id)).toMatchObject({ themeId: 'theme-mcu' });
  expect(backup.themes.map((t) => t.name)).toContain('Микроконтроллеры');

  // Restore a backup of this one schematic after it was deleted: it is back, in its theme.
  await page.request.delete(`/api/documents/${id}`);
  const one = { ...backup, documents: backup.documents.filter((d) => d.id === id) };
  writeFileSync(file, JSON.stringify(one));
  await page.getByTestId('restore-file').setInputFiles(file);
  await expect(page.getByTestId('confirm-dialog')).toContainText(
    L.restoreText(1, backup.themes.length),
  );
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('library-notice')).toHaveText(L.restored(1, 0, 1));
  await searchFor(page, m);
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, `В копии ${m}`).getByTestId('doc-theme')).toHaveText('Микроконтроллеры');

  // A schematic file is not a backup.
  writeFileSync(
    file,
    JSON.stringify({ format: 'ecde-document', version: 1, id: 'x', document: circuitDoc() }),
  );
  await page.getByTestId('restore-file').setInputFiles(file);
  await expect(page.getByTestId('library-error')).toHaveText(L.errors.notBackupFile);
});

test('the draft of the earlier editor becomes a schematic of the list', async ({ page }) => {
  const m = mark();
  await library(page);
  await page.evaluate(
    (draft) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('ecde-author', 2);
        req.onsuccess = () => {
          const tx = req.result.transaction('drafts', 'readwrite');
          tx.objectStore('drafts').put(draft, 'current');
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    { ...circuitDoc(), title: `Черновик ${m}` },
  );
  await page.reload();
  await expect(page.getByTestId('library-notice')).toHaveText(L.draftAdopted);
  await searchFor(page, m);
  await expect(rows(page)).toHaveCount(1);
  // Once: the next start does not add it again.
  await page.reload();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId('library-notice')).toHaveCount(0);
});

test('an address of a schematic that does not exist says so', async ({ page }) => {
  await page.goto(`/d/${uniqueId('missing')}`);
  await expect(page.getByTestId('editor-unavailable')).toContainText(ui.editor.notFound);
  await page.getByTestId('to-library').click();
  await expect(page.getByTestId('library')).toBeVisible();
});

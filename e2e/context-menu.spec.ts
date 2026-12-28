import { expect, test, type Page } from '@playwright/test';
import { clickAt, getDoc, open, place, watchErrors } from './helpers.ts';

/**
 * ADR-048 (owner, 2026-12-25): the context menu acts on the object under the pointer, closes
 * by Esc and by a press outside; Mod+A selects all; the hint of the tool is on the canvas; the
 * tools stay in view while the list of parts scrolls.
 */

const selection = (page: Page) =>
  page.evaluate(() => window.ecdeDebug!.store.getState().selection.map((s) => s.kind));
const items = (page: Page) =>
  page
    .locator('.context-menu button')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));

test('the menu over a part: rotate, duplicate, delete; over a wire: no rotation', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'resistor', { x: 8000, y: 6000 });
  expect(await selection(page)).toEqual([]);

  await clickAt(page, { x: 8000, y: 6000 }, { button: 'right' });
  expect(await selection(page)).toEqual(['part']);
  expect(await items(page)).toEqual([
    'menu-rotate',
    'menu-mirror-x',
    'menu-mirror-y',
    'menu-copy',
    'menu-duplicate',
    'menu-delete',
    'menu-junction',
  ]);
  await page.getByTestId('menu-rotate').click();
  await expect(page.locator('.context-menu')).toHaveCount(0);
  expect((await getDoc(page)).parts[0]!.rotation).toBe(90);

  await clickAt(page, { x: 8000, y: 6000 }, { button: 'right' });
  await page.getByTestId('menu-duplicate').click();
  expect((await getDoc(page)).parts).toHaveLength(2);
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect((await getDoc(page)).parts).toHaveLength(1);

  // A wire: the same menu without the items of a part.
  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 4000, y: 11000 });
  await clickAt(page, { x: 10000, y: 11000 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await clickAt(page, { x: 7000, y: 11000 }, { button: 'right' });
  expect(await selection(page)).toEqual(['wire']);
  expect(await items(page)).toEqual([
    'menu-copy',
    'menu-duplicate',
    'menu-delete',
    'menu-junction',
  ]);
  await page.getByTestId('menu-delete').click();
  expect((await getDoc(page)).wires).toHaveLength(0);
  expect(await selection(page)).toEqual([]);

  await clickAt(page, { x: 8000, y: 6000 }, { button: 'right' });
  await page.getByTestId('menu-delete').click();
  expect((await getDoc(page)).parts).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('the menu over empty sheet: «Вставить» once something is copied; a group stays a group', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'resistor', { x: 6000, y: 6000 });
  await place(page, 'resistor', { x: 12000, y: 6000 });

  await clickAt(page, { x: 16000, y: 11000 }, { button: 'right' });
  expect(await items(page)).toEqual(['menu-junction']);
  await page.keyboard.press('Escape');

  // Both parts selected; the menu over one of them keeps both.
  await page.keyboard.press('ControlOrMeta+KeyA');
  expect(await selection(page)).toEqual(['part', 'part']);
  await expect(page.getByTestId('group-count')).toBeVisible();
  await clickAt(page, { x: 6000, y: 6000 }, { button: 'right' });
  expect(await selection(page)).toEqual(['part', 'part']);
  expect(await items(page)).toEqual([
    'menu-copy',
    'menu-duplicate',
    'menu-delete',
    'menu-junction',
  ]);
  await page.getByTestId('menu-copy').click();

  // Over empty sheet the selection is left alone and «Вставить» is offered.
  await clickAt(page, { x: 16000, y: 11000 }, { button: 'right' });
  expect(await selection(page)).toEqual(['part', 'part']);
  expect(await items(page)).toEqual(['menu-paste', 'menu-junction']);
  await page.getByTestId('menu-paste').click();
  expect((await getDoc(page)).parts).toHaveLength(4);
  expect(errors).toEqual([]);
});

test('the menu closes by Esc and by a press outside the canvas; it stays inside the canvas', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'resistor', { x: 8000, y: 6000 });

  // Esc closes the menu only: the selection made by the right button stays.
  await clickAt(page, { x: 8000, y: 6000 }, { button: 'right' });
  await expect(page.locator('.context-menu')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.context-menu')).toHaveCount(0);
  expect(await selection(page)).toEqual(['part']);
  // The next Esc is the editor's again.
  await page.keyboard.press('Escape');
  expect(await selection(page)).toEqual([]);

  // A key of the editor closes the menu and acts: the part is deleted, no stale menu stays.
  await clickAt(page, { x: 8000, y: 6000 }, { button: 'right' });
  await expect(page.locator('.context-menu')).toHaveCount(1);
  await page.keyboard.press('Delete');
  await expect(page.locator('.context-menu')).toHaveCount(0);
  expect((await getDoc(page)).parts).toHaveLength(0);
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect((await getDoc(page)).parts).toHaveLength(1);

  // A press on the toolbar and on the properties panel.
  for (const outside of ['save-status', 'properties']) {
    await clickAt(page, { x: 8000, y: 6000 }, { button: 'right' });
    await expect(page.locator('.context-menu')).toHaveCount(1);
    await page.getByTestId(outside).click({ position: { x: 5, y: 5 } });
    await expect(page.locator('.context-menu')).toHaveCount(0);
  }

  // The bottom right corner of the canvas: the whole menu is inside it.
  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  await page.mouse.click(canvas.x + canvas.width - 3, canvas.y + canvas.height - 3, {
    button: 'right',
  });
  const menu = (await page.locator('.context-menu').boundingBox())!;
  expect(menu.x + menu.width).toBeLessThanOrEqual(canvas.x + canvas.width);
  expect(menu.y + menu.height).toBeLessThanOrEqual(canvas.y + canvas.height);
  expect(menu.x).toBeGreaterThanOrEqual(canvas.x);
  expect(errors).toEqual([]);
});

test('the menu over the parts list: «Удалить» only, it hides the block', async ({ page }) => {
  await open(page);
  await place(page, 'resistor', { x: 8000, y: 6000 });
  await page.getByTestId('bom-visible').check();
  const bom = (await getDoc(page)).bom;
  expect(bom.visible).toBe(true);
  await clickAt(page, { x: bom.x + 500, y: bom.y + 500 }, { button: 'right' });
  expect(await selection(page)).toEqual(['bom']);
  expect(await items(page)).toEqual(['menu-delete', 'menu-junction']);
  await page.getByTestId('menu-delete').click();
  expect((await getDoc(page)).bom.visible).toBe(false);
});

test('Mod+A in a field selects its text, not the schematic', async ({ page }) => {
  await open(page);
  await place(page, 'resistor', { x: 8000, y: 6000 });
  const title = page.getByLabel('Заголовок', { exact: true });
  await title.click();
  await page.keyboard.press('ControlOrMeta+KeyA');
  expect(await selection(page)).toEqual([]);
  expect(
    await title.evaluate((e) => {
      const i = e as HTMLInputElement;
      return i.selectionEnd! - i.selectionStart! === i.value.length;
    }),
  ).toBe(true);
});

test('the hint of the tool is on the canvas; the tools stay in view when the parts scroll', async ({
  page,
}) => {
  await open(page);
  const hint = page.getByTestId('tool-hint');
  await expect(hint).toContainText('Правая кнопка мыши — меню действий');
  await page.keyboard.press('KeyW');
  await expect(hint).toContainText('Щелчок — излом');
  await expect(hint).toBeInViewport({ ratio: 1 });
  await page.getByTestId('catalog-resistor').click();
  await expect(hint).toContainText('R — повернуть');
  await page.keyboard.press('Escape');

  // The hint lets clicks through: a part lands under it.
  const box = (await hint.boundingBox())!;
  await page.getByTestId('catalog-resistor').click();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.press('Escape');
  expect((await getDoc(page)).parts).toHaveLength(1);

  // The list of parts scrolled to its end: the tools and the search are still there.
  await page.locator('.panel.left').evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await expect(page.getByTestId('tool-wire')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('catalog-search')).toBeInViewport({ ratio: 1 });
  await page.getByTestId('tool-wire').click();
  await expect(page.getByTestId('tool-wire')).toHaveClass(/active/);
});

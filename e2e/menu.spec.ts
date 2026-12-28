import { expect, test } from '@playwright/test';
import { newDocument } from '../src/model/document.ts';
import { ui } from '../src/ui/strings.ts';
import { clickAt, createOnServer, openDoc, place, uniqueId, watchErrors } from './helpers.ts';

/** The dropdown menus of the new look: «Ещё», «⋯» in a row, «Скачать PDF». */

test('the «More» menu opens, moves by arrows and closes by Esc and by a click outside', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/');
  const files = page.getByTestId('library-files');
  await files.click();
  for (const id of ['doc-import', 'backup', 'restore']) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('doc-import')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(files).toBeFocused();

  await files.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.getByRole('heading', { level: 1 }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);

  // The focus leaves the menu by Tab: the menu closes.
  await files.click();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  await expect(page.getByRole('menu')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a long list: the menu of the last row stays on screen; one menu at a time', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const m = uniqueId('длинный').replaceAll('-', '');
  for (let i = 0; i < 30; i++) {
    await createOnServer(page, { ...newDocument(), title: `Схема ${i} ${m}` });
  }
  await page.goto(`/?q=${encodeURIComponent(m)}`);
  const rows = page.getByTestId('doc-row');
  await expect(rows).toHaveCount(30);

  const last = rows.last();
  await last.scrollIntoViewIfNeeded();
  await last.getByTestId('doc-menu').click();
  const box = await page.getByRole('menu').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(800);
  await page.keyboard.press('Escape');

  await rows.first().scrollIntoViewIfNeeded();
  await rows.nth(0).getByTestId('doc-menu').click();
  // The open menu covers the rows under it: the second menu is that of the first row below it,
  // on screen already — a scroll would close the first menu by itself.
  const under = (await page.getByRole('menu').boundingBox())!;
  let next = -1;
  for (let i = 1; i < 30 && next < 0; i++) {
    const b = (await rows.nth(i).getByTestId('doc-menu').boundingBox())!;
    if (b.y > under.y + under.height && b.y + b.height < 800) next = i;
  }
  expect(next).toBeGreaterThan(0);
  await rows.nth(next).getByTestId('doc-menu').click();
  await expect(page.getByRole('menu')).toHaveCount(1);
  await expect(rows.nth(next).getByTestId('doc-menu')).toHaveAttribute('aria-expanded', 'true');
  expect(errors).toEqual([]);
});

test('the editor toolbar: one line with a long title, zoom buttons, the PDF menu and Esc', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const title = `Очень длинный заголовок схемы для проверки верхней панели ${uniqueId()}`
    .padEnd(80, 'ж')
    .slice(0, 80);
  const id = await createOnServer(page, { ...newDocument(), title });
  await openDoc(page, id);

  const bar = page.locator('.topbar');
  expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(60);
  await expect(page.getByTestId('doc-title')).toHaveAttribute('title', title);

  const zoom = page.getByTestId('zoom-input');
  await expect(page.getByRole('spinbutton', { name: ui.editor.zoom })).toBeVisible();
  const before = Number(await zoom.inputValue());
  await page.getByTestId('zoom-in').click();
  await expect.poll(async () => Number(await zoom.inputValue())).toBeGreaterThan(before);
  await page.getByTestId('zoom-out').click();
  await page.getByTestId('zoom-out').click();
  await expect.poll(async () => Number(await zoom.inputValue())).toBeLessThan(before);

  // Esc closes the open menu and nothing else: the selected part stays selected.
  await page.getByTestId('fit').click();
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await clickAt(page, { x: 10000, y: 7500 });
  const rotate = page.getByRole('button', { name: ui.editor.rotate });
  await expect(rotate).toBeVisible();
  await page.getByTestId('export-menu').click();
  await expect(page.getByTestId('export-single')).toBeVisible();
  await expect(page.getByTestId('student')).toBeVisible();
  // The editor's keys do not act behind an open menu.
  await page.keyboard.press('Delete');
  await page.keyboard.press('KeyW');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(rotate).toBeVisible();
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(rotate).toBeVisible();
  expect(errors).toEqual([]);
});

test('a dialog opened from a menu gives the focus back to the menu button', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  const m = uniqueId('фокус').replaceAll('-', '');
  await createOnServer(page, { ...newDocument(), title: `Схема ${m}` });
  await page.goto(`/?q=${encodeURIComponent(m)}`);
  const menu = page.getByTestId('doc-row').getByTestId('doc-menu');

  // Rename, then Esc.
  await menu.click();
  await page.getByTestId('doc-rename').click();
  await expect(page.getByTestId('prompt-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('prompt-dialog')).toHaveCount(0);
  await expect(menu).toBeFocused();

  // Delete, then «Отмена» by the mouse.
  await menu.click();
  await page.getByTestId('doc-delete').click();
  await expect(page.getByTestId('confirm-cancel')).toBeFocused();
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
  await expect(menu).toBeFocused();

  // The export warnings in the editor.
  const id = await createOnServer(page, { ...newDocument(), title: `Предупреждение ${m}` });
  await openDoc(page, id);
  await page.getByTestId('fit').click();
  await place(page, 'lamp', { x: 20500, y: 7500 });
  const exportMenu = page.getByTestId('export-menu');
  await exportMenu.click();
  await page.getByTestId('export-single').click();
  await expect(page.getByTestId('export-warnings')).toBeVisible();
  // The keys act in the dialog, not on the button behind it.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByTestId('export-warnings')).toHaveCount(0);
  await expect(exportMenu).toBeFocused();
  await exportMenu.click();
  await page.getByTestId('export-single').click();
  await page.getByTestId('export-cancel').click();
  await expect(page.getByTestId('export-warnings')).toHaveCount(0);
  await expect(exportMenu).toBeFocused();
  // Space on the button the focus went back to: the editor's pan, not the menu.
  await page.keyboard.press('Space');
  await expect(page.getByRole('menu')).toHaveCount(0);

  // The preview gives the focus back to its button. WebKit does not focus a clicked button —
  // the click drops the focus to the page, and there is nothing to give back.
  const preview = page.getByTestId('preview');
  await preview.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  if (browserName === 'chromium') await expect(preview).toBeFocused();
  expect(errors).toEqual([]);
});

test('«Для ученика» and «Линия разреза» are items of the PDF menu: the arrows reach them, Space keeps the menu open', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const id = await createOnServer(page, { ...newDocument(), title: `Ученик ${uniqueId()}` });
  await openDoc(page, id);
  await page.getByTestId('export-menu').click();
  const student = page.getByRole('menuitemcheckbox', { name: ui.editor.student });
  const cutMark = page.getByRole('menuitemcheckbox', { name: ui.editor.cutMark });
  await expect(student).not.toBeChecked();
  await expect(cutMark).toBeChecked();
  // From the button, ArrowUp goes to the last item: the cut mark (ADR-036), then the pupil's card.
  await page.keyboard.press('ArrowUp');
  await expect(cutMark).toBeFocused();
  await page.keyboard.press('Space');
  await expect(cutMark).not.toBeChecked();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(student).toBeFocused();
  await page.keyboard.press('Space');
  await expect(student).toBeChecked();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('export-single')).toBeFocused();
  expect(errors).toEqual([]);
});

test('the toolbar at 1280 px with a long title shows the whole message', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const title = `Очень длинный заголовок схемы для проверки сообщения ${uniqueId()}`
    .padEnd(80, 'ж')
    .slice(0, 80);
  const id = await createOnServer(page, { ...newDocument(), title });
  await openDoc(page, id);
  await page.keyboard.press('KeyJ');
  await clickAt(page, { x: 10000, y: 7500 });
  await expect(page.getByRole('status')).toHaveText(ui.editor.errors['nothing-to-join']);
  const messages = page.locator('.topbar .messages');
  const cut = await messages.evaluate(
    (e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1,
  );
  expect(cut).toBe(false);
  expect((await page.locator('.topbar').boundingBox())!.height).toBeLessThanOrEqual(60);
  expect(errors).toEqual([]);
});

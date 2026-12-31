import { expect, test } from '@playwright/test';
import { newDocument } from '../src/model/document.ts';
import { stage2Doc } from '../src/test-support/fixtures.ts';
import {
  createOnServer,
  expectFocusKept,
  openWith,
  place,
  uniqueId,
  watchErrors,
} from './helpers.ts';

test('the window with the keys keeps the focus; the editor is back after it', async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, stage2Doc());
  const open = page.getByTestId('shortcuts-open');
  // From the keyboard: WebKit does not focus a clicked button.
  await open.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('shortcuts-close')).toBeFocused();
  await expectFocusKept(page, page.getByTestId('shortcuts'));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shortcuts')).toHaveCount(0);
  await expect(open).toBeFocused();
  // Nothing stays switched off.
  await expect(page.locator('[inert]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the preview keeps the focus, and so does the question over it', async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, stage2Doc());
  // A part over the margin: the download asks first.
  await place(page, 'lamp', { x: 500, y: 13500 });
  const open = page.getByTestId('preview');
  await open.focus();
  await page.keyboard.press('Enter');
  const preview = page.getByRole('dialog');
  await expect(page.getByTestId('preview-close')).toBeFocused();
  await expectFocusKept(page, preview);

  const download = page.getByTestId('preview-download');
  await download.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('export-cancel')).toBeFocused();
  await expectFocusKept(page, page.getByTestId('export-warnings'));
  // Esc closes the upper window only: the lower one takes the focus again and keeps it.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('export-warnings')).toHaveCount(0);
  await expect(download).toBeFocused();
  await expectFocusKept(page, preview);
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await expect(page.locator('[inert]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a window of «Мои схемы» keeps the focus', async ({ page }) => {
  const errors = watchErrors(page);
  const m = uniqueId('окно').replaceAll('-', '');
  await createOnServer(page, { ...newDocument(), title: `Схема ${m}` });
  await page.goto(`/?q=${encodeURIComponent(m)}`);
  const menu = page.getByTestId('doc-row').getByTestId('doc-menu');
  await menu.click();
  await page.getByTestId('doc-delete').click();
  await expect(page.getByTestId('confirm-cancel')).toBeFocused();
  await expectFocusKept(page, page.getByTestId('confirm-dialog'));
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(page.locator('[inert]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

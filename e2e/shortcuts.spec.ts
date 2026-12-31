import { expect, test } from '@playwright/test';
import { stage2Doc } from '../src/test-support/fixtures.ts';
import { getDoc, openWith, watchErrors } from './helpers.ts';

test('the tool buttons say what they do', async ({ page }) => {
  await openWith(page, stage2Doc());
  for (const [id, text] of [
    ['select', 'Esc'],
    ['wire', 'W'],
    ['junction', 'J'],
    ['text', 'текстовый блок'],
  ] as const) {
    await expect(page.getByTestId(`tool-${id}`)).toHaveAttribute('title', new RegExp(text));
  }
});

test('the window with the keys: opens, keeps the editor still, closes', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await openWith(page, stage2Doc());
  const before = await getDoc(page);
  const dialog = page.getByTestId('shortcuts');
  await page.keyboard.press('ControlOrMeta+KeyA');
  await page.getByTestId('shortcuts-open').click();
  await expect(dialog).toContainText('Повернуть деталь на 90°');
  await page.screenshot({ path: `test-results/shortcuts-${browserName}.png` });
  // The editor behind the window does not react.
  await page.keyboard.press('Delete');
  await page.keyboard.press('KeyW');
  expect(await getDoc(page)).toEqual(before);
  await expect(page.getByTestId('tool-wire')).not.toHaveClass(/active/);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // The keys work again.
  await page.keyboard.press('KeyW');
  await expect(page.getByTestId('tool-wire')).toHaveClass(/active/);

  await page.getByTestId('shortcuts-open').click();
  // Space presses the focused button, as in any window.
  await expect(page.getByTestId('shortcuts-close')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(dialog).toHaveCount(0);
  await page.getByTestId('shortcuts-open').click();
  await page.mouse.click(5, 500);
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

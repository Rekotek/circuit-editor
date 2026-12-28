// «Перенумеровать по ГОСТ» (ADR-037): one button, one history step, saved with the document.
import { expect, test, type Page } from '@playwright/test';
import { flasherDoc } from '../src/examples/index.ts';
import { ui } from '../src/ui/strings.ts';
import '../src/ui/editor/debug-hook.ts';
import { getDoc, openWith, watchErrors } from './helpers.ts';

const designators = async (page: Page): Promise<string[]> =>
  (await getDoc(page)).parts.flatMap((p) => (p.designator === null ? [] : [p.designator]));

test('renumber: columns left to right, undo, reload', async ({ page }) => {
  const errors = watchErrors(page);
  // Another title: stage4.spec.ts expects the example's own title only once in «Мои схемы».
  const doc = { ...flasherDoc(), title: 'Перенумерация, проверка' };
  await openWith(page, doc);
  const before = await designators(page);
  // The right column of the flasher, top to bottom, is R4, VD2, R3, VD1.
  const after = before.map((d) => ({ R4: 'R3', R3: 'R4', VD2: 'VD1', VD1: 'VD2' })[d] ?? d);

  await page.getByTestId('renumber').click();
  expect(await designators(page)).toEqual(after);

  // One click, one history step.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect(await designators(page)).toEqual(before);
  await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
  expect(await designators(page)).toEqual(after);

  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.saved, { timeout: 5000 });
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  expect(await designators(page)).toEqual(after);
  expect(errors).toEqual([]);
});

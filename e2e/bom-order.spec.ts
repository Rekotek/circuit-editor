// Rows of «Компоненты и номиналы» dragged into a new order (ADR-034).
import { expect, test, type Page } from '@playwright/test';
import { bomLines } from '../src/model/bom.ts';
import { stage2Doc } from '../src/test-support/fixtures.ts';
import { inspectPdf } from '../src/test-support/pdf-inspect.ts';
import { ui } from '../src/ui/strings.ts';
import '../src/ui/editor/debug-hook.ts';
import { clickAt, exportBytes, getDoc, openWith, watchErrors } from './helpers.ts';

const rowNames = async (page: Page): Promise<string[]> =>
  bomLines(await getDoc(page)).map((l) => l.name);

/**
 * Drag a row's handle onto the row at `to`, by small mouse steps; `aside` releases it that many
 * px to the right of the handle, off it.
 */
async function dragRow(page: Page, handle: string, to: number, aside = 0): Promise<void> {
  const from = await page.getByTestId(handle).boundingBox();
  const target = await page.getByTestId('bom-row').nth(to).boundingBox();
  if (!from || !target) throw new Error('row not on screen');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  const x = from.x + from.width / 2;
  await page.mouse.move(x, target.y + target.height / 2, { steps: 8 });
  if (aside) await page.mouse.move(x + aside, target.y + target.height / 2, { steps: 4 });
  await page.mouse.up();
}

test('parts list rows: drag, undo, sort again, reload, PDF order', async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, stage2Doc());
  await clickAt(page, { x: 15500, y: 9500 }); // the parts list block
  await expect(page.getByTestId('bom-rows')).toBeVisible();
  const sorted = ['C1', 'C2', 'HL1', 'R1', 'R2', 'VD1', 'VT1', 'Провода'];
  expect(await rowNames(page)).toEqual(sorted);
  await expect(page.getByTestId('bom-sort')).toHaveCount(0);

  // The manual row goes up between the parts, then R1 goes first.
  await dragRow(page, 'bom-handle-row', 3);
  expect(await rowNames(page)).toEqual(['C1', 'C2', 'HL1', 'Провода', 'R1', 'R2', 'VD1', 'VT1']);
  await dragRow(page, 'bom-handle-R1', 0);
  const dragged = ['R1', 'C1', 'C2', 'HL1', 'Провода', 'R2', 'VD1', 'VT1'];
  expect(await rowNames(page)).toEqual(dragged);
  await expect(page.getByTestId('bom-row').first()).toContainText('R1');

  // One drop, one history step.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect(await rowNames(page)).toEqual(['C1', 'C2', 'HL1', 'Провода', 'R1', 'R2', 'VD1', 'VT1']);
  await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
  expect(await rowNames(page)).toEqual(dragged);

  // The PDF prints the rows in the dragged order.
  const texts = (await inspectPdf(await exportBytes(page, 'export-single')))[0]!.texts.map(
    (t) => t.str,
  );
  const at = (s: string) => texts.findIndex((t) => t.startsWith(s));
  expect(at('R1 —')).toBeLessThan(at('C1 —'));
  expect(at('Провода —')).toBeLessThan(at('R2 —'));

  // The order is saved with the document.
  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.saved, { timeout: 5000 });
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  expect(await rowNames(page)).toEqual(dragged);

  // «Сортировать заново» brings back the sort.
  await clickAt(page, { x: 15500, y: 9500 });
  await page.getByTestId('bom-sort').click();
  expect(await rowNames(page)).toEqual(sorted);
  await expect(page.getByTestId('bom-sort')).toHaveCount(0);

  // Down the list, released off the handle (the handle's row moves under the pointer).
  await dragRow(page, 'bom-handle-C1', 4, 150);
  // The pointer stops on the middle of R2, not past it: C1 lands above R2.
  expect(await rowNames(page)).toEqual(['C2', 'HL1', 'R1', 'C1', 'R2', 'VD1', 'VT1', 'Провода']);
  await expect(page.locator('.bom-row.dragging')).toHaveCount(0);

  expect(errors).toEqual([]);
});

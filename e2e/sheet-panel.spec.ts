import { expect, test } from '@playwright/test';
import { stage2Doc } from '../src/test-support/fixtures.ts';
import { ui } from '../src/ui/strings.ts';
import { openDoc, openSheetStyle, openWith } from './helpers.ts';

test('the sheet panel: what is used often is in view, the rare is folded (ADR-050)', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = await openWith(page, stage2Doc());
  await expect(page.getByTestId('bom-visible')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('renumber')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('page-format')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('base-input')).toHaveCount(0);
  await page.screenshot({ path: `test-results/sheet-panel-${browserName}.png` });

  await openSheetStyle(page);
  await expect(page.getByTestId('base-input')).toBeVisible();
  await expect(page.getByText(ui.editor.baseHint)).toHaveCount(0);
  await page.getByTestId('base-help').click();
  await expect(page.getByText(ui.editor.baseHint)).toBeVisible();
  await page.screenshot({ path: `test-results/sheet-panel-open-${browserName}.png` });

  // This browser remembers the choice.
  await openDoc(page, id);
  await expect(page.getByTestId('base-input')).toBeVisible();
  await page.getByTestId('sheet-style').click();
  await openDoc(page, id);
  await expect(page.getByTestId('base-input')).toHaveCount(0);
});

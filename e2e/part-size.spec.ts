import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { EXAMPLES } from '../src/examples/index.ts';
import { netsOf } from '../src/model/connectivity.ts';
import { findPart, partBounds } from '../src/model/geometry.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import { circuitDoc } from '../src/test-support/fixtures.ts';
import { ui } from '../src/ui/strings.ts';
import '../src/ui/editor/debug-hook.ts';
import { inspectPdf } from '../src/test-support/pdf-inspect.ts';
import {
  clickAt,
  exportBytes,
  getDoc,
  openSheetStyle,
  openWith,
  pin,
  watchErrors,
} from './helpers.ts';

const revision = (page: Page): Promise<number> =>
  page.evaluate(() => window.ecdeDebug!.store.getState().revision);

const OUT = 'test-results/part-size';
mkdirSync(OUT, { recursive: true });

test('part size (ADR-031): parts grow, wires stay on their pins, a new wire takes the new pin, undo', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await openWith(page, circuitDoc());
  const before = await getDoc(page);
  const width = (d: typeof before) => {
    const b = partBounds(d, findPart(d, 'hl1'));
    return b.x1 - b.x0;
  };

  const widths = async () =>
    [...new Set((await inspectPdf(await exportBytes(page, 'export-single')))[0]!.lineWidths)]
      .map((w) => w.toFixed(3))
      .sort();
  const widthsAt100 = await widths();
  const r0 = await revision(page);

  await openSheetStyle(page);
  await page.getByTestId('part-scale').selectOption('200');
  const big = await getDoc(page);
  expect(big.style.partScale).toBe(200);
  expect(await revision(page)).toBe(r0 + 1);
  expect(width(big)).toBe(2 * width(before));
  expect(checkInvariants(big)).toEqual([]);
  expect(netsOf(big)).toEqual(netsOf(before));
  // Line thickness does not grow with the parts.
  expect(await widths()).toEqual(widthsAt100);
  await page.getByTestId('canvas').screenshot({ path: `${OUT}/circuit-200-${browserName}.png` });

  // One undo: the document as it was; redo: at 200 % again.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect(JSON.stringify(await getDoc(page))).toBe(JSON.stringify(before));
  await expect(page.getByTestId('part-scale')).toHaveValue('100');
  await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
  expect(JSON.stringify(await getDoc(page))).toBe(JSON.stringify(big));

  // The wire tool snaps to the lamp's pin where it is now drawn.
  await page.keyboard.press('KeyW');
  const at = await pin(page, 'HL1', '2');
  await clickAt(page, at);
  await clickAt(page, { x: at.x + 2500, y: at.y });
  await clickAt(page, { x: at.x + 2500, y: at.y }, { button: 'right' });
  const wired = await getDoc(page);
  expect(checkInvariants(wired)).toEqual([]);
  const added = wired.wires.filter((w) => !before.wires.some((o) => o.id === w.id));
  expect(added).toHaveLength(1);
  expect([added[0]!.a, added[0]!.b]).toContainEqual({ kind: 'pin', part: 'hl1', pin: '2' });
  expect(errors).toEqual([]);
});

test('part size: a size the layout has no room for is refused with a message', async ({ page }) => {
  const example = EXAMPLES.find((e) => e.file === 'branches-and-node')!;
  // Its own title: stage4.spec.ts expects one schematic named like the example.
  await openWith(page, { ...example.build(), title: 'Размер деталей: нет места' });
  await openSheetStyle(page);
  await page.getByTestId('part-scale').selectOption('200');
  await expect(
    page.getByText(`${ui.editor.errors['parts-crowded']}: R1, VD1, Земля`).first(),
  ).toBeVisible();
  expect((await getDoc(page)).style.partScale).toBe(100);
  await expect(page.getByTestId('part-scale')).toHaveValue('100');
});

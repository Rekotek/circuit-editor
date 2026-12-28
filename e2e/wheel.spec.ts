// Wheel on a Mac (ADR-039): a mouse wheel sends fractional deltas and zooms, a trackpad sends
// whole ones and pans, however fast. The deltas are from the author's recordings.
import { expect, test, type Page } from '@playwright/test';
import { flasherDoc } from '../src/examples/index.ts';
import '../src/ui/editor/debug-hook.ts';
import { openWith, watchErrors } from './helpers.ts';

const zoom = (page: Page): Promise<number> =>
  page.evaluate(() => window.ecdeDebug?.zoom() ?? Number.NaN);

/** Wheel events over the middle of the canvas, as the browser would send them. */
async function wheel(page: Page, deltas: readonly (readonly [number, number])[]): Promise<void> {
  await page.evaluate((list) => {
    const el = document.querySelector('[data-testid="canvas"]');
    if (!el) throw new Error('no canvas');
    const r = el.getBoundingClientRect();
    for (const [deltaX, deltaY] of list)
      el.dispatchEvent(
        new WheelEvent('wheel', {
          deltaX,
          deltaY,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2,
          bubbles: true,
          cancelable: true,
        }),
      );
  }, deltas);
}

test('wheel on a Mac: the mouse wheel zooms, a fast two-finger scroll pans', async ({ page }) => {
  const errors = watchErrors(page);
  await openWith(page, { ...flasherDoc(), title: 'Колесо, проверка' });
  test.skip(!(await page.evaluate(() => /Mac/i.test(navigator.platform))), 'the Mac rule');
  const start = await zoom(page);

  // A fast vertical two-finger scroll: whole deltas, some of 40 px and more.
  await wheel(page, [
    [0, -1],
    [0, -12],
    [0, -41],
    [0, -55],
    [0, -64],
    [0, -62],
    [0, -44],
    [0, -20],
  ]);
  expect(await zoom(page)).toBe(start);

  // One flicked notch of the mouse wheel away from the user: zoom in.
  await wheel(page, [
    [0, -4.000244140625],
    [0, -41.4],
    [0, -168.3],
    [0, -221.5],
  ]);
  await expect.poll(() => zoom(page)).toBeGreaterThan(start * 1.3);
  const zoomedIn = await zoom(page);
  expect(zoomedIn).toBeLessThan(start * 2.5);

  // The same notch towards the user: back to where it was.
  await wheel(page, [
    [0, 4.000244140625],
    [0, 41.4],
    [0, 168.3],
    [0, 221.5],
  ]);
  await expect.poll(() => zoom(page)).toBeCloseTo(start, 5);
  expect(errors).toEqual([]);
});

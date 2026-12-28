// Elements of multi-element ICs (ADR-018): DD1.1, DD1.2 placed from the palette.
import { expect, test } from '@playwright/test';
import legacyCd4013 from '../src/catalog/symbols/ic-cd4013.json' with { type: 'json' };
import { addPart, setDesignator } from '../src/commands/commands.ts';
import { flasherDoc } from '../src/examples/index.ts';
import { newDocument } from '../src/model/document.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import { parseSymbol } from '../src/model/symbol.ts';
import '../src/ui/editor/debug-hook.ts';
import {
  clickAt,
  dragTo,
  exportBytes,
  getDoc,
  open,
  openWith,
  place,
  serverDoc,
  watchErrors,
} from './helpers.ts';

test('a chip by elements: DD1.1 with the supply, DD1.2, DD2.1, one list row per package', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByTestId('catalog-search').fill('4013');
  await expect(page.getByTestId('catalog-ic-cd4013-1')).toBeVisible();
  await expect(page.locator('.catalog button')).toHaveCount(1);

  await place(page, 'ic-cd4013-1', { x: 4000, y: 5000 });
  await place(page, 'ic-cd4013-1', { x: 9000, y: 5000 });
  await place(page, 'ic-cd4013-1', { x: 14000, y: 5000 });

  let d = await getDoc(page);
  expect(d.parts.map((p) => [p.designator, p.symbol])).toEqual([
    ['DD1.1', 'ic-cd4013-1'],
    ['DD1.2', 'ic-cd4013-2'],
    ['DD2.1', 'ic-cd4013-1'],
  ]);

  // DD2.1 becomes the second flip-flop of DD3: the symbol turns into element 2.
  await clickAt(page, { x: 14000, y: 5000 });
  await page.getByTestId('designator-input').fill('DD3.2');
  await page.getByTestId('designator-input').press('Enter');
  d = await getDoc(page);
  expect(d.parts[2]).toMatchObject({ designator: 'DD3.2', symbol: 'ic-cd4013-2' });

  // An element of another kind is refused with a message under the field.
  await page.getByTestId('designator-input').fill('DD3.3');
  await page.getByTestId('designator-input').press('Enter');
  await expect(page.getByRole('alert')).toContainText('DD1.2');
  expect((await getDoc(page)).parts[2]?.designator).toBe('DD3.2');

  // The parts list: one row per package; its marking is shared by the elements.
  await clickAt(page, { x: 19500, y: 1500 }); // an empty spot: the sheet's properties
  await page.getByTestId('bom-visible').check();
  await clickAt(page, { x: 2000, y: 10500 }); // the parts list block
  await expect(page.getByTestId('bom-value-DD1')).toHaveValue('CD4013');
  await expect(page.getByTestId('bom-value-DD3')).toHaveValue('CD4013');
  await page.getByTestId('bom-value-DD1').fill('К561ТМ2');
  await page.getByTestId('bom-value-DD1').press('Enter');
  d = await getDoc(page);
  expect(d.parts.filter((p) => p.designator?.startsWith('DD1.')).map((p) => p.value)).toEqual([
    'К561ТМ2',
    'К561ТМ2',
  ]);
  expect(checkInvariants(d)).toEqual([]);
  expect(errors).toEqual([]);
});

test('an old schematic with the whole CD4013 body opens, edits, saves and prints as before', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const at = { x: 6000, y: 6000, rotation: 0, mirror: false } as const;
  let old = addPart(parseSymbol(legacyCd4013), at, 'old')(newDocument());
  old = setDesignator('old', 'DD1.1')(old); // named by hand before ADR-018
  const id = await openWith(page, old);
  // WebKit may still be laying out the canvas right after opening: click until the part is picked.
  await expect(async () => {
    await clickAt(page, { x: 6000, y: 6000 });
    await expect(page.getByTestId('value-input')).toBeVisible({ timeout: 500 });
  }).toPass();
  await page.getByTestId('value-input').fill('К561ТМ2');
  await page.getByTestId('value-input').press('Enter');
  // A new flip-flop from the palette is an element and does not take the old part's number.
  await place(page, 'ic-cd4013-1', { x: 15000, y: 6000 });
  const d = await getDoc(page);
  expect(d.parts.map((p) => [p.designator, p.symbol, p.value])).toEqual([
    ['DD1.1', 'ic-cd4013', 'К561ТМ2'],
    ['DD2.1', 'ic-cd4013-1', 'CD4013'],
  ]);
  expect(d.symbols['ic-cd4013']?.unit).toBeUndefined();
  await expect.poll(async () => (await serverDoc(page, id)).body.parts.length).toBe(2);
  const pdf = await exportBytes(page, 'export-single');
  expect(pdf.length).toBeGreaterThan(1000);
  expect(errors).toEqual([]);
});

test('the marking inside NE555 is dragged like any label and stays along the body', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'ic-ne555', { x: 9000, y: 7000 });
  const box = () =>
    page.evaluate(() => {
      const s = window.ecdeDebug!.store;
      return s.layout(s.getState().doc)!.labels.find((l) => l.which === 'value')!.box;
    });
  const b = await box();
  // Standing timer: the marking reads up the page, its box is taller than wide.
  expect(b.y1 - b.y0).toBeGreaterThan(b.x1 - b.x0);
  const grab = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
  await dragTo(page, grab, { x: grab.x, y: grab.y + 500 });
  const d = await getDoc(page);
  expect(d.parts[0]?.labels.value).toEqual({ x: 0, y: 500 });
  const moved = await box();
  expect(moved.y0 - b.y0).toBeCloseTo(500, 3);
  expect(errors).toEqual([]);
});

test('an old schematic updates its symbols by one button; undo brings the old ones back', async ({
  page,
}) => {
  const errors = watchErrors(page);
  // Its own title: the examples test looks for the one «Мигалка на NE555» in the browser's database.
  await openWith(page, { ...flasherDoc(), title: 'Старая мигалка (обновление символов)' });
  const button = page.getByTestId('update-symbols');
  await expect(button).toBeVisible();
  // At the top of the sheet's properties, above the title: the author did not notice it at the
  // bottom of the panel (2026-11-27).
  const top = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
  expect(await top('update-symbols')).toBeLessThan(await top('title-input'));
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(button).toBeInViewport();
  await button.click();
  let d = await getDoc(page);
  expect(d.symbols['ic-ne555']?.version).toBe(7);
  expect(checkInvariants(d)).toEqual([]);
  await expect(button).toHaveCount(0);
  await page.getByTestId('undo').click();
  d = await getDoc(page);
  expect(d.symbols['ic-ne555']?.version).toBe(1);
  expect(errors).toEqual([]);
});

test('the NE556 pair: one click places a generator DA1.1 and a one-shot DA1.2 (ADR-041)', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'ic-ne556-1', { x: 4000, y: 5000 });
  await place(page, 'ic-ne556-pair', { x: 4000, y: 14000 });
  const d = await getDoc(page);
  expect(d.parts.map((p) => [p.designator, p.symbol, p.x, p.y])).toEqual([
    ['DA1.1', 'ic-ne556-1', 4000, 5000],
    ['DA2.1', 'ic-ne556-1', 4000, 14000],
    ['DA2.2', 'ic-ne556-mono-2', 11500, 14000],
  ]);
  expect(checkInvariants(d)).toEqual([]);
  // One undo takes the pair away.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  await expect.poll(async () => (await getDoc(page)).parts.length).toBe(1);
  expect(errors).toEqual([]);
});

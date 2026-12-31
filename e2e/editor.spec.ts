import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { netsOf } from '../src/model/connectivity.ts';
import type { Doc } from '../src/model/document.ts';
import { findPart, isOrthogonalPath, wirePoints } from '../src/model/geometry.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import { inspectPdf } from '../src/test-support/pdf-inspect.ts';
import { ui } from '../src/ui/strings.ts';
import '../src/ui/editor/debug-hook.ts';
import {
  clickAt,
  client,
  docId,
  dragTo,
  exportBytes,
  getDoc,
  open,
  openExportMenu,
  pickPart,
  pin,
  place,
  putCacheRecord,
  watchErrors,
  openSheetStyle,
} from './helpers.ts';

const OUT = 'test-results/stage1';
mkdirSync(OUT, { recursive: true });

const revision = (page: Page): Promise<number> =>
  page.evaluate(() => window.ecdeDebug!.store.getState().revision);

async function buildCircuit(page: Page): Promise<void> {
  await place(page, 'battery-pack', { x: 5000, y: 7500 });
  await place(page, 'switch-spst', { x: 10000, y: 5000 });
  await place(page, 'lamp', { x: 15000, y: 7500 });
  await place(page, 'ground', { x: 7500, y: 9250 });
  const gnd = (await getDoc(page)).parts.find((p) => p.symbol === 'ground')!.id;
  await clickAt(page, await pin(page, 'GB1', '+'));
  await clickAt(page, { x: 4000, y: 5000 });
  await clickAt(page, await pin(page, 'SA1', '1'));
  await clickAt(page, await pin(page, 'SA1', '2'));
  await clickAt(page, await pin(page, 'HL1', '1'));
  await clickAt(page, await pin(page, 'HL1', '2'));
  await clickAt(page, { x: 16000, y: 11000 });
  await clickAt(page, { x: 6000, y: 11000 });
  await clickAt(page, await pin(page, 'GB1', '-'));
  await clickAt(page, await pin(page, 'GB1', '-'));
  await clickAt(page, { x: 7500, y: 7500 });
  await clickAt(page, await pin(page, gnd, 'gnd'));
}

function expectedNets(d: Doc): string[][] {
  const id = (des: string) => d.parts.find((p) => p.designator === des)!.id;
  const gnd = d.parts.find((p) => p.symbol === 'ground')!.id;
  return [
    [`${id('GB1')}:+`, `${id('SA1')}:1`].sort(),
    [`${id('GB1')}:-`, `${gnd}:gnd`, `${id('HL1')}:2`].sort(),
    [`${id('HL1')}:1`, `${id('SA1')}:2`].sort(),
  ].sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
}

async function setZoom(page: Page, percent: number): Promise<void> {
  await page.getByTestId('zoom-input').fill(String(percent));
  await page.getByTestId('zoom-input').press('Enter');
  await expect.poll(() => page.evaluate(() => Math.round(window.ecdeDebug!.zoom()))).toBe(percent);
}

test('stage 1: build the circuit by mouse, move, rotate, undo, thickness, PDF, draft', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await buildCircuit(page);

  const built = await getDoc(page);
  expect(built.wires).toHaveLength(4);
  expect(checkInvariants(built)).toEqual([]);
  expect(netsOf(built)).toEqual(expectedNets(built));
  await page.getByTestId('canvas').screenshot({ path: `${OUT}/circuit-${browserName}.png` });

  // Drag the lamp 5 mm right and 2.5 mm down: one history step.
  const hl = built.parts.find((p) => p.designator === 'HL1')!.id;
  const r0 = await revision(page);
  const from = await client(page, { x: 15000, y: 7700 });
  const to = await client(page, { x: 15500, y: 7950 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x + 40, to.y + 30, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  expect(await revision(page)).toBe(r0 + 1);
  let d = await getDoc(page);
  expect(findPart(d, hl)).toMatchObject({ x: 15500, y: 7750 });

  // R rotates the selected lamp; wires follow, stay orthogonal, the nets are the same.
  await page.keyboard.press('KeyR');
  d = await getDoc(page);
  expect(findPart(d, hl).rotation).toBe(90);
  expect(checkInvariants(d)).toEqual([]);
  expect(netsOf(d)).toEqual(expectedNets(built));
  for (const w of d.wires) expect(isOrthogonalPath(wirePoints(d, w))).toBe(true);
  await page.getByTestId('canvas').screenshot({ path: `${OUT}/moved-rotated-${browserName}.png` });

  // Undo twice → the document as built, byte for byte; redo twice → rotated again.
  const rotated = JSON.stringify(d);
  await page.keyboard.press('ControlOrMeta+KeyZ');
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect(JSON.stringify(await getDoc(page))).toBe(JSON.stringify(built));
  await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
  await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
  expect(JSON.stringify(await getDoc(page))).toBe(rotated);

  // Base thickness 0.35 → 0.70 in the sheet properties.
  await page.keyboard.press('Escape');
  await openSheetStyle(page);
  await page.getByTestId('base-input').fill('0.7');
  await page.getByTestId('base-input').press('Enter');
  expect((await getDoc(page)).style.base).toBe(70);

  // PDF: one card A5 landscape; two copies on portrait A4.
  const [card] = await inspectPdf(await exportBytes(page, 'export-single'));
  expect(card!.widthMm).toBeCloseTo(210, 2);
  expect(card!.heightMm).toBeCloseTo(148, 2);
  expect(card!.lineWidths.every((w) => w > 0)).toBe(true);
  const [sheet] = await inspectPdf(await exportBytes(page, 'export-two-up'));
  expect(sheet!.widthMm).toBeCloseTo(210, 2);
  expect(sheet!.heightMm).toBeCloseTo(297, 2);

  // The PDF does not depend on the canvas zoom.
  await setZoom(page, 37);
  const at37 = await exportBytes(page, 'export-single');
  await setZoom(page, 400);
  const at400 = await exportBytes(page, 'export-single');
  expect(Buffer.from(at400).equals(Buffer.from(at37))).toBe(true);

  // Preview: the same scene, without grid and highlights.
  await page.getByTestId('preview').click();
  await expect(page.getByTestId('preview-svg')).toBeVisible();
  await page.getByTestId('preview-svg').screenshot({ path: `${OUT}/preview-${browserName}.png` });
  await page.getByTestId('preview-close').click();

  // Draft survives a reload (wait for the autosave first).
  const before = await getDoc(page);
  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.saved, { timeout: 5000 });
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  expect(await getDoc(page)).toEqual(before);

  expect(errors).toEqual([]);
});

test('keys by physical code: W, R, Esc with a Russian layout (synthetic events)', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  const press = (code: string, key: string) =>
    page.evaluate(
      ([c, k]) =>
        window.dispatchEvent(new KeyboardEvent('keydown', { code: c, key: k, bubbles: true })),
      [code, key],
    );
  await press('KeyW', 'ц');
  await expect(page.getByTestId('tool-wire')).toHaveClass(/active/);
  await press('Escape', 'Escape');
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  await pickPart(page, 'lamp');
  await press('KeyR', 'к');
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().tool)).toMatchObject({
    rotation: 90,
  });
  // Keys typed in a text field do not reach the canvas.
  await press('Escape', 'Escape');
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await clickAt(page, { x: 10000, y: 7700 });
  await page.getByTestId('value-input').fill('');
  await page.getByTestId('value-input').press('KeyR');
  await page.getByTestId('value-input').press('Backspace');
  const d = await getDoc(page);
  expect(d.parts).toHaveLength(1);
  expect(d.parts[0]!.rotation).toBe(0);
  expect(errors).toEqual([]);
});

test('a taken designator is refused with a message; the document keeps the old one', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await pickPart(page, 'lamp');
  await clickAt(page, { x: 6000, y: 6000 });
  await clickAt(page, { x: 12000, y: 6000 });
  await page.keyboard.press('Escape');
  await clickAt(page, { x: 12000, y: 6200 });
  await page.getByTestId('designator-input').fill('HL1');
  await page.getByTestId('designator-input').press('Enter');
  await expect(page.getByRole('alert')).toHaveText(ui.editor.errors['designator-taken']);
  expect((await getDoc(page)).parts.map((p) => p.designator)).toEqual(['HL1', 'HL2']);
  expect(errors).toEqual([]);
});

test('a broken cache record does not stop the editor: the server copy opens', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.saved, { timeout: 5000 });
  await putCacheRecord(page, {
    id: await docId(page),
    doc: { schema: 99, nonsense: true },
    meta: null,
    themeId: null,
    dirty: true,
  });
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  const d = await getDoc(page);
  expect(d.parts).toEqual([]);
  expect(d.page).toEqual({ format: 'A5', orientation: 'landscape', margin: 1000 });
  expect(errors).toEqual([]);
});

test('an edit typed without Enter is kept when another part is clicked on the canvas', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await pickPart(page, 'lamp');
  await clickAt(page, { x: 6000, y: 6000 });
  await clickAt(page, { x: 12000, y: 6000 });
  await page.keyboard.press('Escape');
  await clickAt(page, { x: 6000, y: 6200 });
  await page.getByTestId('value-input').fill('2,5 В');
  await clickAt(page, { x: 12000, y: 6200 });
  await expect(page.getByTestId('value-input')).toHaveValue('');
  await page.getByTestId('designator-input').fill('HL5');
  await clickAt(page, { x: 6000, y: 6200 });
  await expect(page.getByTestId('value-input')).toHaveValue('2,5 В');
  const d = await getDoc(page);
  expect(d.parts.map((p) => [p.designator, p.value])).toEqual([
    ['HL1', '2,5 В'],
    ['HL5', ''],
  ]);
  expect(errors).toEqual([]);
});

test('Space for panning does not press the focused button again', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await clickAt(page, { x: 10000, y: 7700 });
  await page.getByRole('button', { name: ui.editor.rotate }).click();
  expect((await getDoc(page)).parts[0]!.rotation).toBe(90);
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  expect((await getDoc(page)).parts[0]!.rotation).toBe(90);
  expect(errors).toEqual([]);
});

test('the cut mark of two copies can be switched off; the browser remembers it (ADR-036)', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'lamp', { x: 10000, y: 7500 });
  const dashed = async (): Promise<number> => {
    const [sheet] = await inspectPdf(await exportBytes(page, 'export-two-up'));
    return sheet!.paths.filter((p) => p.dashed).length;
  };
  expect(await dashed()).toBe(1);
  await openExportMenu(page);
  await expect(page.getByTestId('cut-mark')).toBeChecked();
  await page.getByTestId('cut-mark').uncheck();
  expect(await dashed()).toBe(0);

  await page.reload();
  await openExportMenu(page);
  await expect(page.getByTestId('cut-mark')).not.toBeChecked();
  await page.keyboard.press('Escape');

  // The preview shows the same sheet and changes the same choice.
  await page.getByTestId('preview').click();
  await page.getByTestId('preview-two-up').check();
  const lines = page.getByTestId('preview-svg').locator('[stroke-dasharray]');
  await expect(lines).toHaveCount(0);
  await page.getByTestId('preview-cut-mark').check();
  await expect(lines).toHaveCount(1);
  await page.getByTestId('preview-close').click();
  expect(await dashed()).toBe(1);
  expect(errors).toEqual([]);
});

test('the preview is modal: editor keys do nothing behind it, Esc closes it', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await clickAt(page, { x: 10000, y: 7700 });
  await page.getByTestId('preview').click();
  await expect(page.getByTestId('preview-svg')).toBeVisible();
  await page.keyboard.press('KeyR');
  await page.keyboard.press('Backspace');
  const d = await getDoc(page);
  expect(d.parts).toHaveLength(1);
  expect(d.parts[0]!.rotation).toBe(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('preview-svg')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a cached copy with a dangling reference is not loaded: the server copy opens', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'lamp', { x: 10000, y: 7500 });
  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.saved, { timeout: 5000 });
  const good = await getDoc(page);
  await putCacheRecord(page, {
    id: await docId(page),
    doc: {
      ...good,
      wires: [
        {
          id: 'w',
          a: { kind: 'pin', part: 'missing', pin: '1' },
          b: { kind: 'free', at: { x: 0, y: 0 } },
          bends: [],
        },
      ],
    },
    meta: null,
    themeId: null,
    dirty: true,
  });
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  expect(await getDoc(page)).toEqual(good);
  expect(errors).toEqual([]);
});

// Owner, 2026-11-23: text and line thickness typed in the properties show on the sheet at once.
test('text and thickness show on the sheet while they are typed; the commit is one step', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  const committed = () => page.evaluate(() => window.ecdeDebug!.store.committedDoc);
  const scene = page.getByTestId('scene');
  // The widest stroke drawn on the sheet: it follows the base thickness.
  const widest = () =>
    page.evaluate(() =>
      Math.max(
        ...[...document.querySelectorAll('[data-testid=scene] [stroke-width]')].map((e) =>
          Number(e.getAttribute('stroke-width')),
        ),
      ),
    );
  await place(page, 'lamp', { x: 12000, y: 7500 });
  await page.keyboard.press('Escape');
  const thin = await widest();
  const r0 = await revision(page);

  await openSheetStyle(page);
  await page.getByTestId('base-input').fill('0.7');
  await expect.poll(widest).toBeCloseTo(thin * 2, 0);
  expect((await getDoc(page)).style.base).toBe(70);
  expect((await committed()).style.base).toBe(35);
  expect(await revision(page)).toBe(r0);
  await page.getByTestId('base-input').fill('0.'); // unfinished: the last valid value stays
  expect((await getDoc(page)).style.base).toBe(70);
  await page.getByTestId('base-input').fill('0.6');
  await page.getByTestId('base-input').press('Enter');
  expect((await committed()).style.base).toBe(60);
  expect(await revision(page)).toBe(r0 + 1);

  await page.getByTestId('tool-text').click();
  await clickAt(page, { x: 5000, y: 5000 });
  const r = await revision(page);
  await page.getByTestId('text-input').fill('');
  await page.getByTestId('text-input').pressSequentially('Вопрос');
  await expect(scene.locator('[data-text="Вопрос"]')).toHaveCount(1);
  await expect(page.getByTestId('text-input')).toHaveValue('Вопрос');
  expect(await revision(page)).toBe(r);
  await clickAt(page, { x: 19000, y: 13000 }); // a click on the canvas commits the field
  expect((await committed()).texts[0]!.text).toBe('Вопрос');
  expect(await revision(page)).toBe(r + 1);

  // The block is grabbed on the selection outline drawn 6 px outside its frame.
  await clickAt(page, { x: 6000, y: 5500 });
  const scale = await page.evaluate(() => {
    const a = window.ecdeDebug!.toClient({ x: 0, y: 0 });
    return (window.ecdeDebug!.toClient({ x: 1000, y: 0 }).x - a.x) / 1000;
  });
  const outline = { x: 7000, y: 5000 - 6 / scale };
  await dragTo(page, outline, { x: outline.x + 1000, y: outline.y + 500 });
  expect((await committed()).texts[0]).toMatchObject({ x: 6000, y: 5500 });

  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  await expect(scene.locator('[data-text="Вопрос"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Owner, 2026-11-23: a hand shows where a drag would move something.
test('the canvas pointer is a hand over a part, a closed hand while dragging, a crosshair elsewhere', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'lamp', { x: 12000, y: 7500 });
  const canvas = page.getByTestId('canvas');
  const cursor = () => canvas.evaluate((el) => getComputedStyle(el).cursor);
  const move = async (p: { x: number; y: number }) => {
    const c = await client(page, p);
    await page.mouse.move(c.x, c.y);
  };
  await move({ x: 18000, y: 12000 });
  expect(await cursor()).toBe('crosshair');
  await move({ x: 12000, y: 7500 });
  expect(await cursor()).toBe('grab');
  await page.mouse.down();
  await move({ x: 13000, y: 8000 });
  expect(await cursor()).toBe('grabbing');
  await page.mouse.up();
  expect(await cursor()).toBe('grab');
  await move({ x: 18000, y: 12000 });
  expect(await cursor()).toBe('crosshair');
  expect(errors).toEqual([]);
});

test('ready() turns true only together with the fitted sheet: tests never aim at stale points', async ({
  page,
}) => {
  // Watch ready() from inside the page, as often as the page lets us, and keep what toClient
  // answered at the first true. A test that starts right then must aim where the sheet is.
  await page.addInitScript(() => {
    const w = window as unknown as { firstReady?: { x: number; y: number; zoom: number } };
    const look = () => {
      const d = window.ecdeDebug;
      if (w.firstReady || !d?.ready()) return false;
      w.firstReady = { ...d.toClient({ x: 15000, y: 7500 }), zoom: d.zoom() };
      return true;
    };
    const byTask = () => look() || w.firstReady || setTimeout(byTask, 0);
    const byFrame = () => look() || w.firstReady || requestAnimationFrame(byFrame);
    byTask();
    requestAnimationFrame(byFrame);
  });
  await open(page);
  for (let i = 0; i < 3; i++) {
    if (i > 0) {
      await page.reload();
      await expect(page.getByTestId('canvas')).toBeVisible();
    }
    await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
    // Let any pending render land before comparing.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
    const [first, settled] = await page.evaluate(() => {
      const d = window.ecdeDebug!;
      return [
        (window as unknown as { firstReady: unknown }).firstReady,
        { ...d.toClient({ x: 15000, y: 7500 }), zoom: d.zoom() },
      ];
    });
    expect(first).toEqual(settled);
  }
});

test('arrows move the selected part by a grid step; a field keeps its arrows (ADR-033)', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await place(page, 'lamp', { x: 15000, y: 7500 });
  await page.keyboard.press('Escape');
  await clickAt(page, { x: 15000, y: 7700 });
  const id = (await getDoc(page)).parts[0]!.id;
  const r0 = await revision(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  expect(findPart(await getDoc(page), id)).toMatchObject({ x: 15500, y: 7750 });
  expect(await revision(page)).toBe(r0 + 3);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowUp');
  expect(findPart(await getDoc(page), id)).toMatchObject({ x: 15250, y: 7500 });

  // Shift and Mod leave the part alone; so does an arrow typed in a field.
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await page.getByTestId('zoom-input').focus();
  await page.keyboard.press('ArrowLeft');
  expect(findPart(await getDoc(page), id)).toMatchObject({ x: 15250, y: 7500 });

  await page.getByTestId('zoom-input').blur();
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect(findPart(await getDoc(page), id)).toMatchObject({ x: 15250, y: 7750 });

  // With the canvas menu open the arrows are not the editor's.
  await clickAt(page, { x: 6000, y: 11000 }, { button: 'right' });
  await expect(page.locator('.context-menu')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  expect(findPart(await getDoc(page), id)).toMatchObject({ x: 15250, y: 7750 });
  expect(errors).toEqual([]);
});

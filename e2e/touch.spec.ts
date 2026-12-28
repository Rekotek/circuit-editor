import { expect, test, type Page } from '@playwright/test';
import { checkInvariants } from '../src/model/invariants.ts';
import type { Point } from '../src/units/index.ts';
import '../src/ui/editor/debug-hook.ts';
import { SECTIONS } from '../src/catalog/index.ts';
import { clickAt, client, getDoc, open, pickPart, pin, watchErrors } from './helpers.ts';

// Finger input on the canvas (ADR-032). Chromium: real touch events through CDP
// (Input.dispatchTouchEvent). Playwright has no finger move in WebKit (only `touchscreen.tap`):
// there the moves are synthetic PointerEvents of type 'touch' sent to the canvas — the same
// handlers, without pointer capture and without the browser's own touch handling.
test.use({ hasTouch: true });

type Fingers = {
  /** Touch points in client px, in finger order; each call sends the full set of fingers down. */
  start: (pts: Point[]) => Promise<void>;
  move: (pts: Point[]) => Promise<void>;
  /** Every finger up. */
  end: () => Promise<void>;
};

async function fingers(page: Page, browserName: string): Promise<Fingers> {
  if (browserName !== 'chromium') return syntheticFingers(page);
  const cdp = await page.context().newCDPSession(page);
  const send = (type: string, pts: Point[]) =>
    cdp
      .send('Input.dispatchTouchEvent', {
        type: type as 'touchStart',
        touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })),
      })
      .then(() => undefined);
  return {
    start: (pts) => send('touchStart', pts),
    move: (pts) => send('touchMove', pts),
    end: () => send('touchEnd', []),
  };
}

/** PointerEvents of type 'touch' dispatched on the canvas (WebKit). */
function syntheticFingers(page: Page): Fingers {
  let down: Point[] = [];
  const send = (type: string, pts: { id: number; p: Point }[]) =>
    page.evaluate(
      ({ type, pts }) => {
        const el = document.querySelector('[data-testid=canvas]')!;
        for (const { id, p } of pts)
          el.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              cancelable: true,
              pointerType: 'touch',
              pointerId: 100 + id,
              isPrimary: id === 0,
              clientX: p.x,
              clientY: p.y,
              button: type === 'pointermove' ? -1 : 0,
              buttons: type === 'pointerup' ? 0 : 1,
            }),
          );
      },
      { type, pts },
    );
  return {
    start: async (pts) => {
      const added = pts.slice(down.length).map((p, k) => ({ id: down.length + k, p }));
      down = pts;
      await send('pointerdown', added);
    },
    move: async (pts) => {
      down = pts;
      await send(
        'pointermove',
        pts.map((p, id) => ({ id, p })),
      );
    },
    end: async () => {
      const all = down.map((p, id) => ({ id, p }));
      down = [];
      await send('pointerup', all);
    },
  };
}

/** One finger from `a` to `b` (client px) in steps. */
async function swipe(f: Fingers, a: Point, b: Point, steps = 6): Promise<void> {
  await f.start([a]);
  for (let i = 1; i <= steps; i++)
    await f.move([{ x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }]);
  await f.end();
}

/** Picks a part in the palette by finger, unfolding its section first. */
async function tapPart(page: Page, symbol: string): Promise<void> {
  const section = SECTIONS.find((s) => s.symbols.some((d) => d.id === symbol))!;
  const header = page.getByTestId(`catalog-section-${section.id}`);
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.tap();
  await page.getByTestId(`catalog-${symbol}`).tap();
}

test('a tap places one part, selects it, and the tool becomes «Выбор»', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  // Buttons by finger: a click would be a mouse and hide the touch-only controls.
  await tapPart(page, 'lamp');
  const at = await client(page, { x: 8000, y: 6000 });
  await page.touchscreen.tap(at.x, at.y);
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  const d = await getDoc(page);
  expect(d.parts).toHaveLength(1);
  expect(d.parts[0]).toMatchObject({ x: 8000, y: 6000 });
  const sel = await page.evaluate(() => window.ecdeDebug!.store.getState().selection);
  expect(sel).toEqual([{ kind: 'part', id: d.parts[0]!.id }]);
  // A second tap elsewhere places nothing: it only clears the selection.
  const away = await client(page, { x: 15000, y: 11000 });
  await page.touchscreen.tap(away.x, away.y);
  expect((await getDoc(page)).parts).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('one finger on the empty sheet pans it, no rubber band', async ({ page, browserName }) => {
  const errors = watchErrors(page);
  await open(page);
  const f = await fingers(page, browserName);
  const corner = { x: 0, y: 0 };
  const before = await client(page, corner);
  const a = await client(page, { x: 10000, y: 7000 });
  await swipe(f, a, { x: a.x + 120, y: a.y + 60 });
  await expect
    .poll(async () => {
      const c = await client(page, corner);
      return [Math.round(c.x - before.x), Math.round(c.y - before.y)];
    })
    .toEqual([120, 60]);
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().selection)).toEqual([]);
  expect(await page.getByTestId('marquee').count()).toBe(0);
  expect(errors).toEqual([]);
});

test('two fingers pinch around their midpoint, also in the part tool: no part', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  const f = await fingers(page, browserName);
  await pickPart(page, 'lamp');
  const zoom0 = await page.evaluate(() => window.ecdeDebug!.zoom());
  const c = await client(page, { x: 10000, y: 7000 });
  await f.start([{ x: c.x - 50, y: c.y }]);
  await f.start([
    { x: c.x - 50, y: c.y },
    { x: c.x + 50, y: c.y },
  ]);
  for (let i = 1; i <= 5; i++)
    await f.move([
      { x: c.x - 50 - i * 20, y: c.y },
      { x: c.x + 50 + i * 20, y: c.y },
    ]);
  await f.end();
  await expect.poll(() => page.evaluate(() => window.ecdeDebug!.zoom())).toBeCloseTo(zoom0 * 3, 0);
  // The sheet point under the midpoint stayed there.
  const mid = await client(page, { x: 10000, y: 7000 });
  expect(Math.abs(mid.x - c.x)).toBeLessThan(2);
  expect(Math.abs(mid.y - c.y)).toBeLessThan(2);
  expect((await getDoc(page)).parts).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('a finger drags only a selected part; on an unselected one it pans', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await pickPart(page, 'lamp');
  await clickAt(page, { x: 8000, y: 6000 });
  await page.keyboard.press('Escape');
  const f = await fingers(page, browserName);
  const body = { x: 8000, y: 6200 };

  // Not selected: the sheet pans, the part stays.
  const corner0 = await client(page, { x: 0, y: 0 });
  const a = await client(page, body);
  await swipe(f, a, { x: a.x + 80, y: a.y });
  await expect
    .poll(async () => Math.round((await client(page, { x: 0, y: 0 })).x - corner0.x))
    .toBe(80);
  let d = await getDoc(page);
  expect(d.parts[0]).toMatchObject({ x: 8000, y: 6000 });
  expect(d.wires).toHaveLength(0);

  // Tap selects it; then the finger moves it: one history step.
  const b = await client(page, body);
  await page.touchscreen.tap(b.x, b.y);
  const rev = await page.evaluate(() => window.ecdeDebug!.store.getState().revision);
  const to = await client(page, { x: 10000, y: 7000 });
  await swipe(f, b, to);
  d = await getDoc(page);
  expect(d.parts[0]!.x).not.toBe(8000);
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().revision)).toBe(rev + 1);

  // A second finger during the drag puts the part back and pinches.
  const before = d.parts[0]!;
  const c = await client(page, { x: before.x, y: before.y + 200 });
  await f.start([c]);
  await f.move([{ x: c.x + 40, y: c.y }]);
  await f.start([
    { x: c.x + 40, y: c.y },
    { x: c.x + 200, y: c.y },
  ]);
  await f.move([
    { x: c.x + 30, y: c.y },
    { x: c.x + 230, y: c.y },
  ]);
  await f.end();
  d = await getDoc(page);
  expect(d.parts[0]).toMatchObject({ x: before.x, y: before.y });
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().revision)).toBe(rev + 1);
  expect(errors).toEqual([]);
});

test('a wire by taps ends with «Готово»; the mouse never sees the button', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  // The mouse: the wire tool shows no «Готово».
  await page.getByTestId('tool-wire').click();
  await expect(page.getByTestId('touch-done')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('tool-wire').tap();
  await expect(page.getByTestId('touch-done')).toBeVisible();
  // A pen is a mouse (ADR-032): its press hides the button; the next finger brings it back.
  await page.evaluate(() =>
    document.body.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'pen', isPrimary: true }),
    ),
  );
  await expect(page.getByTestId('touch-done')).toHaveCount(0);
  for (const p of [
    { x: 4000, y: 8000 },
    { x: 12000, y: 8000 },
    { x: 12000, y: 11000 },
  ]) {
    const c = await client(page, p);
    await page.touchscreen.tap(c.x, c.y);
  }
  await page.getByTestId('touch-done').tap();
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  await expect(page.getByTestId('touch-done')).toHaveCount(0);
  const d = await getDoc(page);
  expect(d.wires).toHaveLength(1);
  expect(checkInvariants(d)).toEqual([]);
  expect([d.wires[0]!.a, d.wires[0]!.b]).toContainEqual({
    kind: 'free',
    at: { x: 12000, y: 11000 },
  });
  // A tap on a pin starts a wire there; no hover mark stays under the lifted finger.
  await pickPart(page, 'lamp');
  await clickAt(page, { x: 16000, y: 4000 });
  await page.keyboard.press('Escape');
  const lampPin = await client(page, await pin(page, 'HL1', '1'));
  await page.touchscreen.tap(lampPin.x, lampPin.y);
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().wire !== null)).toBe(true);
  await expect(page.getByTestId('hover-pin')).toHaveCount(0);
  await page.getByTestId('touch-done').tap();
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().wire)).toBeNull();

  // «Готово» in the part tool: back to «Выбор», no part.
  await tapPart(page, 'lamp');
  await page.getByTestId('touch-done').tap();
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  expect((await getDoc(page)).parts).toHaveLength(1);
  expect(errors).toEqual([]);
});

// ADR-048: a long press over a part selects it and offers its actions; near the far corner of
// the canvas the menu opens on the other side of the finger and still keeps away from it.
test('a long press over a part near the corner: its menu stands clear of the finger', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByTestId('catalog-resistor').click();
  await clickAt(page, { x: 19000, y: 13500 });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  expect((await getDoc(page)).parts).toHaveLength(1);

  const f = await fingers(page, browserName);
  const c = await client(page, { x: 19000, y: 13500 });
  await f.start([c]);
  await page.waitForTimeout(700);
  await f.end();
  await expect(page.getByTestId('menu-rotate')).toBeVisible();
  expect(
    await page.evaluate(() => window.ecdeDebug!.store.getState().selection.map((s) => s.kind)),
  ).toEqual(['part']);
  const canvas = (await page.getByTestId('canvas').boundingBox())!;
  const menu = (await page.locator('.context-menu').boundingBox())!;
  // No room right of and below the finger: the menu is left of and above it, the gap kept.
  expect(menu.x + menu.width).toBeLessThan(c.x - 16);
  expect(menu.y + menu.height).toBeLessThan(c.y - 16);
  expect(menu.x).toBeGreaterThanOrEqual(canvas.x);
  expect(menu.y).toBeGreaterThanOrEqual(canvas.y);
  // The lift opened nothing and deleted nothing.
  expect((await getDoc(page)).parts).toHaveLength(1);
  await page.getByTestId('menu-delete').tap();
  expect((await getDoc(page)).parts).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('a long press acts as the right button: menu over a junction', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  // Two crossing wires and a junction, by mouse.
  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 4000, y: 8000 });
  await clickAt(page, { x: 12000, y: 8000 });
  await clickAt(page, { x: 12000, y: 8000 }, { button: 'right' });
  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 8000, y: 5000 });
  await clickAt(page, { x: 8000, y: 11000 });
  await clickAt(page, { x: 8000, y: 11000 }, { button: 'right' });
  await page.keyboard.press('KeyJ');
  await clickAt(page, { x: 8000, y: 8000 });
  await page.keyboard.press('Escape');
  expect((await getDoc(page)).nodes).toHaveLength(1);

  const f = await fingers(page, browserName);
  const c = await client(page, { x: 8000, y: 8000 });
  await f.start([c]);
  await page.waitForTimeout(700);
  await f.end();
  await expect(page.getByTestId('menu-remove-junction')).toBeVisible();
  // The menu stands beside the finger: the lift does not land on an item.
  const menu = (await page.locator('.context-menu').boundingBox())!;
  expect(menu.x).toBeGreaterThan(c.x + 16);
  expect(menu.y).toBeGreaterThan(c.y + 16);
  expect((await getDoc(page)).nodes).toHaveLength(1);
  await page.getByTestId('menu-remove-junction').tap();
  expect((await getDoc(page)).nodes).toHaveLength(0);

  // A long press while a wire is drawn ends it, as the right button does.
  await page.getByTestId('tool-wire').tap();
  for (const p of [
    { x: 14000, y: 4000 },
    { x: 18000, y: 4000 },
  ]) {
    const q = await client(page, p);
    await page.touchscreen.tap(q.x, q.y);
  }
  const h = await client(page, { x: 18000, y: 9000 });
  await f.start([h]);
  await page.waitForTimeout(700);
  await f.end();
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  await expect(page.locator('.context-menu')).toHaveCount(0);
  expect((await getDoc(page)).wires).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('finger radii: a pin is reached from 12 px when zoomed in; a part body when zoomed out', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  // At the middle of the A5 sheet: the zoom buttons zoom around the canvas middle.
  const at = { x: 10500, y: 7500 };
  await pickPart(page, 'resistor');
  await clickAt(page, at);
  await page.keyboard.press('Escape');
  // Fitted sheet (small zoom): a tap on the body selects it, it does not start a wire.
  const body = await client(page, at);
  await page.touchscreen.tap(body.x, body.y);
  let st = await page.evaluate(() => {
    const s = window.ecdeDebug!.store.getState();
    return { wire: s.wire !== null, sel: s.selection.length };
  });
  expect(st).toEqual({ wire: false, sel: 1 });

  // Zoomed in: 12 px beside a pin starts a wire there (the mouse needs 9 px).
  for (let i = 0; i < 6; i++) await page.getByTestId('zoom-in').tap();
  const p = await pin(page, 'R1', '1');
  const c = await client(page, p);
  await page.touchscreen.tap(c.x, c.y - 12);
  st = await page.evaluate(() => {
    const s = window.ecdeDebug!.store.getState();
    return { wire: s.wire !== null, sel: s.selection.length };
  });
  expect(st).toEqual({ wire: true, sel: 0 });
  expect(errors).toEqual([]);
});

// Narrow window (ADR-032): the canvas takes the whole width, the panels slide over it.
for (const size of [
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
]) {
  test(`${size.width}×${size.height}: the canvas is wide, the panels open by buttons`, async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await page.setViewportSize(size);
    await open(page);
    const canvas = (await page.getByTestId('canvas').boundingBox())!;
    expect(canvas.width).toBeGreaterThanOrEqual(size.width - 1);
    for (const id of ['preview', 'export-menu', 'open-catalog', 'open-properties', 'fit']) {
      const b = (await page.getByTestId(id).boundingBox())!;
      expect(b.x, id).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, id).toBeLessThanOrEqual(size.width);
    }
    const catalog = page.locator('.panel.left');
    const props = page.getByTestId('properties');
    await expect(catalog).toBeHidden();
    await expect(props).toBeHidden();

    // The catalog: a part chosen closes it; the tool is the part.
    await page.getByTestId('open-catalog').tap();
    await expect(catalog).toBeVisible();
    await tapPart(page, 'lamp');
    await expect(catalog).toBeHidden();
    const at = await client(page, { x: 8000, y: 6000 });
    await page.touchscreen.tap(at.x, at.y);
    expect((await getDoc(page)).parts).toHaveLength(1);

    // The properties of the new part; a tap on the sheet closes the panel and changes nothing.
    await page.getByTestId('open-properties').tap();
    await expect(props).toBeVisible();
    await expect(props.locator('h2').nth(1)).toBeVisible();
    await page.getByTestId('drawer-backdrop').tap();
    await expect(props).toBeHidden();
    const sel = await page.evaluate(() => window.ecdeDebug!.store.getState().selection.length);
    expect(sel).toBe(1);
    expect(errors).toEqual([]);
  });
}

test('wide window: the panels stay beside the canvas, no panel buttons', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await open(page);
  await expect(page.getByTestId('open-catalog')).toBeHidden();
  await expect(page.getByTestId('open-properties')).toBeHidden();
  await expect(page.locator('.panel.left')).toBeVisible();
  await expect(page.getByTestId('properties')).toBeVisible();
});

import { expect, test } from '@playwright/test';
import { netFinder, wireKey } from '../src/model/connectivity.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import '../src/ui/editor/debug-hook.ts';
import { getSymbol } from '../src/catalog/index.ts';
import { addPart, addWire } from '../src/commands/commands.ts';
import { newDocument } from '../src/model/document.ts';
import { clickAt, client, getDoc, open, openWith, pickPart, watchErrors } from './helpers.ts';

// Owner, 2026-11-24: the right button ends a wire (as Esc) and switches to «Выбор»; a junction
// dot is deleted from the context menu — the wires stay, the connection goes.
test('right button: wire ends, tool «Выбор»; context menu deletes a junction', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);

  // W, two clicks, the mouse moves on, right button: the wire ends at the last click.
  await page.keyboard.press('KeyW');
  await expect(page.getByTestId('tool-wire')).toHaveClass(/active/);
  await clickAt(page, { x: 4000, y: 8000 });
  await clickAt(page, { x: 12000, y: 8000 });
  const away = await client(page, { x: 12000, y: 10000 });
  await page.mouse.move(away.x, away.y);
  await clickAt(page, { x: 12000, y: 10000 }, { button: 'right' });
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  await expect(page.locator('.context-menu')).toHaveCount(0);
  let d = await getDoc(page);
  expect(d.wires).toHaveLength(1);
  expect([d.wires[0]!.a, d.wires[0]!.b]).toContainEqual({
    kind: 'free',
    at: { x: 12000, y: 8000 },
  });

  // A part being placed: the right button drops it and switches to «Выбор».
  await pickPart(page, 'lamp');
  const ghostAt = await client(page, { x: 16000, y: 4000 });
  await page.mouse.move(ghostAt.x, ghostAt.y);
  await clickAt(page, { x: 16000, y: 4000 }, { button: 'right' });
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  expect((await getDoc(page)).parts).toHaveLength(0);

  // A crossing wire, a junction on the crossing from the menu, then «Удалить узел».
  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 8000, y: 5000 });
  await clickAt(page, { x: 8000, y: 11000 });
  await clickAt(page, { x: 8000, y: 11000 }, { button: 'right' });
  await clickAt(page, { x: 8000, y: 8000 }, { button: 'right' });
  await expect(page.getByTestId('menu-remove-junction')).toHaveCount(0);
  await page.getByTestId('menu-junction').click();
  d = await getDoc(page);
  expect(d.nodes).toHaveLength(1);
  expect(d.wires).toHaveLength(4);

  await clickAt(page, { x: 8000, y: 8000 }, { button: 'right' });
  await expect(page.getByTestId('menu-junction')).toHaveCount(1);
  await page.getByTestId('menu-remove-junction').click();
  d = await getDoc(page);
  expect(checkInvariants(d)).toEqual([]);
  expect(d.nodes).toHaveLength(0);
  expect(d.wires).toHaveLength(2);
  const net = netFinder(d);
  expect(net(wireKey(d.wires[0]!.id))).not.toBe(net(wireKey(d.wires[1]!.id)));

  // Undo brings the junction back.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect((await getDoc(page)).nodes).toHaveLength(1);
  expect(errors).toEqual([]);
});

// ADR-027 (owner, 2026-11-25): a short press of Space acts as the right button; Space held with
// a drag still pans and keeps the tool.
test('short Space: wire ends, tool «Выбор»; Space with a drag pans and keeps the tool', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);

  // The tool button keeps the focus after a click: Space must not press it again.
  await page.getByTestId('tool-wire').click();
  await clickAt(page, { x: 4000, y: 8000 });
  await clickAt(page, { x: 12000, y: 8000 });
  const away = await client(page, { x: 12000, y: 10000 });
  await page.mouse.move(away.x, away.y);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  const d = await getDoc(page);
  expect(d.wires).toHaveLength(1);
  expect([d.wires[0]!.a, d.wires[0]!.b]).toContainEqual({
    kind: 'free',
    at: { x: 12000, y: 8000 },
  });

  // Junction tool: Space leaves it, nothing added.
  await page.keyboard.press('KeyJ');
  await expect(page.getByTestId('tool-junction')).toHaveClass(/active/);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);

  // Space held with a drag: the sheet moves, the wire tool stays.
  await page.keyboard.press('KeyW');
  const before = await client(page, { x: 10000, y: 10000 });
  await page.keyboard.down('Space');
  await page.mouse.move(before.x, before.y);
  await page.mouse.down();
  await page.mouse.move(before.x + 60, before.y + 40, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const after = await client(page, { x: 10000, y: 10000 });
  expect(after.x - before.x).toBeCloseTo(60, 0);
  await expect(page.getByTestId('tool-wire')).toHaveClass(/active/);
  expect((await getDoc(page)).wires).toHaveLength(1);
  expect(errors).toEqual([]);
});

// Owner, 2026-12-19: the dot on a pin with two wires (the cathode of VD7 on the LED bus) is
// deleted from the same menu: the bus becomes one wire, the pin is left touching it.
test('context menu deletes the dot on a pin with two wires', async ({ page }) => {
  const errors = watchErrors(page);
  const pinEnd = { kind: 'pin' as const, part: 'r', pin: '2' };
  const free = (y: number) => ({ kind: 'free' as const, at: { x: 11000, y } });
  let doc = addPart(
    getSymbol('resistor'),
    { x: 10000, y: 10000, rotation: 0, mirror: false },
    'r',
  )(newDocument());
  doc = addWire({ id: 'up', a: free(8000), b: pinEnd, bends: [] })(doc);
  doc = addWire({ id: 'down', a: pinEnd, b: free(12000), bends: [] })(doc);
  await openWith(page, doc);
  await expect(page.getByTestId('touch')).toHaveCount(0);

  await clickAt(page, { x: 11000, y: 10000 }, { button: 'right' });
  await page.getByTestId('menu-remove-junction').click();
  const d = await getDoc(page);
  expect(checkInvariants(d)).toEqual([]);
  expect(d.wires).toHaveLength(1);
  expect(d.wires[0]!.a.kind === 'pin' || d.wires[0]!.b.kind === 'pin').toBe(false);
  await expect(page.getByTestId('touch')).toHaveCount(1);

  // One wire on a pin: no dot, so no «Удалить узел».
  await clickAt(page, { x: 9000, y: 10000 }, { button: 'right' });
  await expect(page.getByTestId('menu-junction')).toHaveCount(1);
  await expect(page.getByTestId('menu-remove-junction')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Owner, 2026-12-19: over a «касание без соединения» marker the menu item that joins is named
// «Соединить»; elsewhere it stays «Поставить узел».
test('context menu says «Соединить» over a touch without connection', async ({ page }) => {
  const errors = watchErrors(page);
  const r = getSymbol('resistor');
  let doc = addPart(r, { x: 10000, y: 10000, rotation: 0, mirror: false }, 'a')(newDocument());
  doc = addPart(r, { x: 12000, y: 10000, rotation: 0, mirror: false }, 'b')(doc); // b:1 on a:2
  await openWith(page, doc);
  await expect(page.getByTestId('touch')).toHaveCount(1);

  await clickAt(page, { x: 8000, y: 14000 }, { button: 'right' });
  await expect(page.getByTestId('menu-junction')).toHaveText('Поставить узел');
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);

  await clickAt(page, { x: 11000, y: 10000 }, { button: 'right' });
  await expect(page.getByTestId('menu-junction')).toHaveText('Соединить');
  await page.getByTestId('menu-junction').click();
  await expect(page.getByTestId('touch')).toHaveCount(0);
  expect(errors).toEqual([]);
});

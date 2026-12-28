import { expect, test } from '@playwright/test';
import { netFinder, pinKey } from '../src/model/connectivity.ts';
import type { Doc } from '../src/model/document.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import '../src/ui/editor/debug-hook.ts';
import { clickAt, docId, getDoc, open, place, serverDoc, watchErrors } from './helpers.ts';

const joined = (d: Doc, a: string, b: string): boolean => {
  const net = netFinder(d);
  const pinOf = (designator: string, pin: string): string =>
    pinKey(d.parts.find((p) => p.designator === designator)!.id, pin);
  return net(pinOf(a, '2')) === net(pinOf(b, '1'));
};

test('pin to pin: "Узел" by J and by the menu joins two touching pins (ADR-022)', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  const id = await docId(page);

  // R1:2 lies on R2:1 at (11000, 10000); R3:2 lies on R4:1 at (11000, 16000). No wires.
  await place(page, 'resistor', { x: 10000, y: 10000 });
  await place(page, 'resistor', { x: 12000, y: 10000 });
  await place(page, 'resistor', { x: 10000, y: 16000 });
  await place(page, 'resistor', { x: 12000, y: 16000 });
  await expect(page.getByTestId('touch')).toHaveCount(2);

  await page.keyboard.press('KeyJ');
  await clickAt(page, { x: 11000, y: 10000 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('touch')).toHaveCount(1);

  await clickAt(page, { x: 11000, y: 16000 }, { button: 'right' });
  await page.getByTestId('menu-junction').click();
  await expect(page.getByTestId('touch')).toHaveCount(0);

  const d = await getDoc(page);
  expect(checkInvariants(d)).toEqual([]);
  expect(joined(d, 'R1', 'R2')).toBe(true);
  expect(joined(d, 'R3', 'R4')).toBe(true);
  // The server takes the document with the joints.
  await expect.poll(async () => (await serverDoc(page, id)).body.wires.length).toBe(2);
  expect(errors).toEqual([]);
});

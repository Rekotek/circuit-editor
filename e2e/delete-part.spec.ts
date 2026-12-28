import { expect, test } from '@playwright/test';
import { getSymbol } from '../src/catalog/index.ts';
import { addPart, addWire } from '../src/commands/commands.ts';
import { placeJunction } from '../src/commands/wires.ts';
import { netFinder, pinKey } from '../src/model/connectivity.ts';
import { newDocument, type Doc } from '../src/model/document.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import '../src/ui/editor/debug-hook.ts';
import { clickAt, getDoc, openWith, serverDoc, watchErrors } from './helpers.ts';

const at = (x: number, y: number) => ({ x, y, rotation: 0 as const, mirror: false });
const pin = (part: string, p: string) => ({ kind: 'pin' as const, part, pin: p });

/**
 * As in the owner's CD4017 card (2026-12-18): wires from R1 and R3 meet on pin 2 of X at
 * (15000, 12000), and R4:1 is joined to that pin pin-to-pin (ADR-022).
 */
function bus(): Doc {
  const r = getSymbol('resistor');
  let doc = newDocument();
  doc = addPart(r, at(10000, 10000), 'r1')(doc);
  doc = addPart(r, at(14000, 12000), 'x')(doc);
  doc = addPart(r, at(18000, 14000), 'r3')(doc);
  doc = addPart(r, at(16000, 12000), 'r4')(doc);
  doc = addWire({ id: 'w1', a: pin('r1', '2'), b: pin('x', '2'), bends: [{ x: 15000, y: 10000 }] })(
    doc,
  );
  doc = addWire({ id: 'w2', a: pin('x', '2'), b: pin('r3', '1'), bends: [{ x: 15000, y: 14000 }] })(
    doc,
  );
  let n = 0;
  return placeJunction({ x: 15000, y: 12000 }, () => `j${++n}`)(doc);
}

test('deleting a part keeps the wires on its pin connected: no free ends, no touches', async ({
  page,
}) => {
  const errors = watchErrors(page);
  const id = await openWith(page, bus());
  await expect(page.getByTestId('free-end')).toHaveCount(0);
  await expect(page.getByTestId('touch')).toHaveCount(0);

  await clickAt(page, { x: 14000, y: 12000 });
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('selected-box')).toHaveCount(0);

  const d = await getDoc(page);
  expect(d.parts.map((p) => p.id).sort()).toEqual(['r1', 'r3', 'r4']);
  expect(checkInvariants(d)).toEqual([]);
  const net = netFinder(d);
  expect(net(pinKey('r1', '2'))).toBe(net(pinKey('r4', '1')));
  expect(net(pinKey('r3', '1'))).toBe(net(pinKey('r4', '1')));
  await expect(page.getByTestId('free-end')).toHaveCount(0);
  await expect(page.getByTestId('touch')).toHaveCount(0);
  await expect.poll(async () => (await serverDoc(page, id)).body.parts.length).toBe(3);
  expect(errors).toEqual([]);
});

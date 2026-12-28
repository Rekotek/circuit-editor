import { expect, test } from '@playwright/test';
import { wirePoints } from '../src/model/geometry.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import '../src/ui/editor/debug-hook.ts';
import { clickAt, client, docId, getDoc, open, serverDoc, watchErrors } from './helpers.ts';

// ADR-024 (owner, 2026-11-25): with Option/Alt held the next leg of a wire goes straight to the
// cursor at any angle — the crossed wires of a multivibrator.
test('Option/Alt draws a slanted leg; two slanted wires cross without a junction', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);

  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 4000, y: 4000 });
  // Alt pressed while the wire is drawn: the preview turns straight at once.
  const to = await client(page, { x: 9000, y: 8000 });
  await page.mouse.move(to.x, to.y);
  await page.keyboard.down('Alt');
  await expect.poll(() => page.evaluate(() => window.ecdeDebug!.store.getState().slant)).toBe(true);
  await clickAt(page, { x: 9000, y: 8000 });
  await page.keyboard.up('Alt');
  await page.keyboard.press('Escape');

  // The second wire: Alt held for the whole click.
  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 4000, y: 8000 });
  await page.keyboard.down('Alt');
  await clickAt(page, { x: 9000, y: 4000 });
  await page.keyboard.up('Alt');
  await page.keyboard.press('Escape');

  const d = await getDoc(page);
  expect(checkInvariants(d)).toEqual([]);
  expect(d.wires.map((w) => wirePoints(d, w))).toEqual([
    [
      { x: 4000, y: 4000 },
      { x: 9000, y: 8000 },
    ],
    [
      { x: 4000, y: 8000 },
      { x: 9000, y: 4000 },
    ],
  ]);
  // Crossing is not a connection (ADR-003).
  expect(d.nodes).toHaveLength(0);

  // Alt released: the next wire is orthogonal again.
  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 12000, y: 4000 });
  await clickAt(page, { x: 15000, y: 6000 });
  await page.keyboard.press('Escape');
  const last = (await getDoc(page)).wires[2]!;
  expect(last.bends).toHaveLength(1);

  // The server keeps the slanted wires as drawn.
  const id = await docId(page);
  await expect.poll(async () => (await serverDoc(page, id)).body.wires.length).toBe(3);
  const saved = (await serverDoc(page, id)).body;
  expect(saved.wires.slice(0, 2)).toEqual(d.wires);
  expect(errors).toEqual([]);
});

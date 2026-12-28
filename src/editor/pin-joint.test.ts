import { describe, expect, it } from 'vitest';
import { getSymbol } from '../catalog/index.ts';
import { addPart, deletePart, movePart } from '../commands/commands.ts';
import { deleteSelection, moveSelection } from '../commands/group.ts';
import { connectWire, placeJunction } from '../commands/wires.ts';
import { itemAt, itemsInside } from './hit-test.ts';
import { layoutDocument } from '../scene/document-scene.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { copySelection, pasteClip } from '../model/clipboard.ts';
import { netFinder, pinKey } from '../model/connectivity.ts';
import { newDocument, type Doc } from '../model/document.ts';
import { isOrthogonalPath, isPinJoint, wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { touches } from '../model/warnings.ts';

const fonts = loadTestFonts();
const at = (x: number, y: number) => ({ x, y, rotation: 0 as const, mirror: false });
function ids(prefix = 'j'): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}
const ok = (doc: Doc): Doc => {
  expect(checkInvariants(doc)).toEqual([]);
  return doc;
};
const POINT = { x: 11000, y: 10000 };

/** R1 (pins at 9000 and 11000) and R2 (pins at 11000 and 13000): R1:2 lies on R2:1, no wire. */
function touching(): Doc {
  const r = getSymbol('resistor');
  let doc = addPart(r, at(10000, 10000), 'r1')(newDocument());
  doc = addPart(r, at(12000, 10000), 'r2')(doc);
  return ok(doc);
}
const joined = (doc: Doc): boolean => {
  const net = netFinder(doc);
  return net(pinKey('r1', '2')) === net(pinKey('r2', '1'));
};

describe('pin-to-pin junction (ADR-022)', () => {
  it('before: two pins on one spot are a touch, not a connection', () => {
    const doc = touching();
    expect(joined(doc)).toBe(false);
    expect(touches(doc)).toEqual([POINT]);
  });

  it('"Узел" on two touching pins connects them with an invisible joint; the warning goes', () => {
    const doc = ok(placeJunction(POINT, ids())(touching()));
    expect(joined(doc)).toBe(true);
    expect(touches(doc)).toEqual([]);
    expect(doc.wires).toHaveLength(1);
    expect(isPinJoint(doc, doc.wires[0]!)).toBe(true);
    expect(doc.nodes).toHaveLength(0);
  });

  it('a second "Узел" on the same spot has nothing to join, as on an existing node', () => {
    const once = placeJunction(POINT, ids())(touching());
    expect(() => placeJunction(POINT, ids('k'))(once)).toThrow(/Nothing to join/);
  });

  it('the joint draws nothing: the scene equals the scene without it', () => {
    const before = touching();
    const after = placeJunction(POINT, ids())(before);
    expect(layoutDocument(after, fonts).scene).toEqual(layoutDocument(before, fonts).scene);
  });

  it('a pin with a joint and a wire is a branch point: three conductors get a dot', () => {
    let doc = placeJunction(POINT, ids())(touching());
    const plain = layoutDocument(doc, fonts).scene;
    doc = ok(
      connectWire(
        {
          id: 'w',
          a: { kind: 'pin', part: 'r1', pin: '2' },
          b: { kind: 'free', at: { x: 11000, y: 14000 } },
          bends: [],
        },
        ids('w'),
      )(doc),
    );
    const dots = (d: Doc) =>
      layoutDocument(d, fonts).scene.items.filter((p) => p.kind === 'circle').length;
    expect(dots(doc)).toBe(1);
    expect(plain.items.filter((p) => p.kind === 'circle')).toHaveLength(0);
  });

  it('moving one part away turns the joint into an ordinary wire', () => {
    let doc = placeJunction(POINT, ids())(touching());
    doc = ok(movePart('r2', 2000, 0)(doc));
    const w = doc.wires[0]!;
    expect(isPinJoint(doc, w)).toBe(false);
    expect(wirePoints(doc, w)).toEqual([POINT, { x: 13000, y: 10000 }]);
    expect(joined(doc)).toBe(true);
  });

  it('moving it back makes a joint again instead of refusing the move', () => {
    let doc = placeJunction(POINT, ids())(touching());
    doc = movePart('r2', 2000, 0)(doc);
    doc = ok(movePart('r2', -2000, 0)(doc));
    expect(doc.parts.find((p) => p.id === 'r2')!.x).toBe(12000);
    expect(isPinJoint(doc, doc.wires[0]!)).toBe(true);
    expect(touches(doc)).toEqual([]);
  });

  it('a pin-to-pin wire that collapses when its part moves onto the other pin becomes a joint', () => {
    const r = getSymbol('resistor');
    let doc = addPart(r, at(10000, 10000), 'r1')(newDocument());
    doc = addPart(r, at(14000, 10000), 'r2')(doc);
    doc = connectWire(
      {
        id: 'w',
        a: { kind: 'pin', part: 'r1', pin: '2' },
        b: { kind: 'pin', part: 'r2', pin: '1' },
        bends: [],
      },
      ids('w'),
    )(doc);
    doc = ok(movePart('r2', -2000, 0)(doc));
    expect(isPinJoint(doc, doc.wires[0]!)).toBe(true);
  });

  it('moving both parts together keeps the joint', () => {
    let doc = placeJunction(POINT, ids())(touching());
    const sel = [
      { kind: 'part' as const, id: 'r1' },
      { kind: 'part' as const, id: 'r2' },
    ];
    doc = ok(moveSelection(sel, 0, 5000)(doc));
    expect(isPinJoint(doc, doc.wires[0]!)).toBe(true);
    expect(joined(doc)).toBe(true);
  });

  it('moving one part across makes an L-shaped wire along the pin axis', () => {
    let doc = placeJunction(POINT, ids())(touching());
    doc = ok(movePart('r2', 0, 3000)(doc));
    expect(isOrthogonalPath(wirePoints(doc, doc.wires[0]!))).toBe(true);
    expect(joined(doc)).toBe(true);
  });

  it('deleting a part removes the joint instead of leaving a zero-length free end', () => {
    const doc = placeJunction(POINT, ids())(touching());
    expect(ok(deletePart('r2')(doc)).wires).toEqual([]);
    expect(ok(deleteSelection([{ kind: 'part', id: 'r1' }])(doc)).wires).toEqual([]);
  });

  it('copy takes the joint with both parts, and drops it with one part', () => {
    const doc = placeJunction(POINT, ids())(touching());
    const both = copySelection(doc, [
      { kind: 'part', id: 'r1' },
      { kind: 'part', id: 'r2' },
    ]);
    expect(both.wires).toHaveLength(1);
    const pasted = ok(pasteClip(doc, both, { x: 0, y: 5000 }, ids('p')).doc);
    expect(pasted.wires.filter((w) => isPinJoint(pasted, w))).toHaveLength(2);
    expect(touches(pasted)).toEqual([]);
    const one = copySelection(doc, [{ kind: 'part', id: 'r2' }]);
    expect(one.wires).toEqual([]);
  });

  it('the joint is not selectable: a click picks the part, a frame takes only the parts', () => {
    const doc = placeJunction(POINT, ids())(touching());
    const r = { part: 300, wire: 300, text: 300 };
    expect(itemAt(doc, null, POINT, r)?.kind).toBe('part');
    const inside = itemsInside(doc, null, { x0: 0, y0: 0, x1: 30000, y1: 30000 });
    expect(inside.map((i) => i.kind)).toEqual(['part', 'part']);
  });
});

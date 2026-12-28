import { describe, expect, it } from 'vitest';
import { netFinder, wireKey } from '../model/connectivity.ts';
import { newDocument, type Doc } from '../model/document.ts';
import { wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { addPart, addWire, CommandError } from './commands.ts';
import { placeJunction, removeJunction, type Junction } from './wires.ts';
import { getSymbol } from '../catalog/index.ts';
import { freeEnds, touches } from '../model/warnings.ts';

// Owner, 2026-11-24: a junction dot can be deleted. The wires stay where they are, the
// connection goes: wires that went straight through the dot become one wire again, any other
// wire gets a free end there.

function ids(prefix = 'n'): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}
const free = (x: number, y: number) => ({ kind: 'free' as const, at: { x, y } });
const sameNet = (doc: Doc, a: string, b: string): boolean => {
  const net = netFinder(doc);
  return net(wireKey(a)) === net(wireKey(b));
};
const nodeAt = (doc: Doc, x: number, y: number) =>
  doc.nodes.find((n) => n.at.x === x && n.at.y === y)!;

/** A horizontal wire and a vertical wire crossing at (3000, 2000), joined by a junction. */
function crossing(): Doc {
  let doc = newDocument();
  doc = addWire({ id: 'h', a: free(1000, 2000), b: free(5000, 2000), bends: [] })(doc);
  doc = addWire({ id: 'v', a: free(3000, 0), b: free(3000, 4000), bends: [] })(doc);
  return placeJunction({ x: 3000, y: 2000 }, ids('j'))(doc);
}

describe('removeJunction', () => {
  it('a junction on a crossing: two straight wires again, not connected', () => {
    const before = crossing();
    expect(before.nodes).toHaveLength(1);
    expect(before.wires).toHaveLength(4);
    const doc = removeJunction(
      { kind: 'node', node: nodeAt(before, 3000, 2000).id },
      ids(),
    )(before);
    expect(checkInvariants(doc)).toEqual([]);
    expect(doc.nodes).toEqual([]);
    expect(doc.wires).toHaveLength(2);
    const paths = doc.wires.map((w) => wirePoints(doc, w));
    expect(paths).toContainEqual([
      { x: 1000, y: 2000 },
      { x: 5000, y: 2000 },
    ]);
    expect(paths.some((p) => p.length === 2 && p.every((q) => q.x === 3000))).toBe(true);
    const [a, b] = doc.wires;
    expect(sameNet(doc, a!.id, b!.id)).toBe(false);
  });

  it('a T-branch: the bus becomes one wire, the branch gets a free end on the dot', () => {
    let doc = newDocument();
    doc = addWire({ id: 'bus', a: free(1000, 2000), b: free(5000, 2000), bends: [] })(doc);
    doc = addWire({ id: 'br', a: free(3000, 2000), b: free(3000, 4000), bends: [] })(doc);
    doc = placeJunction({ x: 3000, y: 2000 }, ids('j'))(doc);
    expect(doc.nodes).toHaveLength(1);
    doc = removeJunction({ kind: 'node', node: doc.nodes[0]!.id }, ids())(doc);
    expect(checkInvariants(doc)).toEqual([]);
    expect(doc.nodes).toEqual([]);
    expect(doc.wires).toHaveLength(2);
    const bus = doc.wires.find((w) => wirePoints(doc, w).every((p) => p.y === 2000))!;
    const branch = doc.wires.find((w) => w !== bus)!;
    expect(wirePoints(doc, bus)).toEqual([
      { x: 1000, y: 2000 },
      { x: 5000, y: 2000 },
    ]);
    const ends = [branch.a, branch.b];
    expect(ends).toContainEqual(free(3000, 2000));
    expect(sameNet(doc, bus.id, branch.id)).toBe(false);
  });

  it('three wires at a corner node: the straight pair merges, the third is cut off', () => {
    // Left, up and down from (3000, 2000): up and down are opposite.
    let doc = newDocument();
    doc = addWire({ id: 'l', a: free(1000, 2000), b: free(3000, 2000), bends: [] })(doc);
    doc = addWire({ id: 'u', a: free(3000, 0), b: free(3000, 2000), bends: [] })(doc);
    doc = addWire({ id: 'd', a: free(3000, 2000), b: free(3000, 4000), bends: [] })(doc);
    doc = placeJunction({ x: 3000, y: 2000 }, ids('j'))(doc);
    expect(doc.nodes).toHaveLength(1);
    doc = removeJunction({ kind: 'node', node: doc.nodes[0]!.id }, ids())(doc);
    expect(checkInvariants(doc)).toEqual([]);
    expect(doc.nodes).toEqual([]);
    expect(doc.wires).toHaveLength(2);
    const vertical = doc.wires.find((w) => wirePoints(doc, w).every((p) => p.x === 3000))!;
    expect(wirePoints(doc, vertical)).toEqual([
      { x: 3000, y: 0 },
      { x: 3000, y: 4000 },
    ]);
    const left = doc.wires.find((w) => w !== vertical)!;
    expect([left.a, left.b]).toContainEqual(free(3000, 2000));
  });

  it('is one undo step: the document before is unchanged', () => {
    const before = crossing();
    const copy = structuredClone(before);
    removeJunction({ kind: 'node', node: before.nodes[0]!.id }, ids())(before);
    expect(before).toEqual(copy);
  });

  it('refuses a missing node', () => {
    expect(() => removeJunction({ kind: 'node', node: 'nope' }, ids())(crossing())).toThrow(
      CommandError,
    );
  });
});

// Owner, 2026-12-19: the dot on a pin with two or more wires (the cathode of VD7 on the LED
// bus) is deleted the same way: the wires leave the pin, a straight pair becomes one wire.
describe('removeJunction on a pin', () => {
  const r = getSymbol('resistor');
  const at = (x: number, y: number) => ({ x, y, rotation: 0 as const, mirror: false });
  const pin = (part: string, p: string) => ({ kind: 'pin' as const, part, pin: p });
  const R2: Junction = { kind: 'pin', part: 'r', pin: '2' };
  /** R at (10000, 10000): pin 2 at (11000, 10000), a bus through it up and down. */
  function bus(): Doc {
    let doc = addPart(r, at(10000, 10000), 'r')(newDocument());
    doc = addWire({ id: 'up', a: free(11000, 8000), b: pin('r', '2'), bends: [] })(doc);
    doc = addWire({ id: 'down', a: pin('r', '2'), b: free(11000, 12000), bends: [] })(doc);
    return doc;
  }
  const onPin = (doc: Doc) =>
    doc.wires.flatMap((w) => [w.a, w.b]).filter((e) => e.kind === 'pin' && e.part === 'r');

  it('a bus through the pin becomes one wire; the pin is left touching it, not connected', () => {
    const doc = removeJunction(R2, ids())(bus());
    expect(checkInvariants(doc)).toEqual([]);
    expect(onPin(doc)).toEqual([]);
    expect(doc.wires).toHaveLength(1);
    expect(wirePoints(doc, doc.wires[0]!)).toEqual([
      { x: 11000, y: 8000 },
      { x: 11000, y: 12000 },
    ]);
    expect(touches(doc)).toEqual([{ x: 11000, y: 10000 }]);
  });

  it('two wires at an angle both get a free end on the pin', () => {
    let doc = addPart(r, at(10000, 10000), 'r')(newDocument());
    doc = addWire({ id: 'up', a: free(11000, 8000), b: pin('r', '2'), bends: [] })(doc);
    doc = addWire({ id: 'right', a: pin('r', '2'), b: free(13000, 10000), bends: [] })(doc);
    doc = removeJunction(R2, ids())(doc);
    expect(checkInvariants(doc)).toEqual([]);
    expect(onPin(doc)).toEqual([]);
    expect(freeEnds(doc)).toHaveLength(4);
  });

  it('a pin-to-pin joint on the pin goes too (ADR-022)', () => {
    let doc = addPart(r, at(10000, 10000), 'r')(newDocument());
    doc = addPart(r, at(12000, 10000), 'r2')(doc); // r2:1 on r:2
    doc = addWire({ id: 'up', a: free(11000, 8000), b: pin('r', '2'), bends: [] })(doc);
    doc = placeJunction({ x: 11000, y: 10000 }, ids('j'))(doc);
    expect(doc.wires).toHaveLength(2);
    doc = removeJunction(R2, ids())(doc);
    expect(checkInvariants(doc)).toEqual([]);
    expect(doc.wires.map((w) => w.id)).toEqual(['up']);
    expect(onPin(doc)).toEqual([]);
  });

  it('refuses a pin with fewer than two wires: there is no dot', () => {
    let doc = addPart(r, at(10000, 10000), 'r')(newDocument());
    doc = addWire({ id: 'up', a: free(11000, 8000), b: pin('r', '2'), bends: [] })(doc);
    expect(() => removeJunction(R2, ids())(doc)).toThrow(CommandError);
  });
});

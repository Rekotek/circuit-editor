import { describe, expect, it } from 'vitest';
import { addWire, deletePart } from '../commands/commands.ts';
import { connectWire, deleteWire, placeJunction, type NewWire } from '../commands/wires.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { netFinder, wireKey } from './connectivity.ts';
import { newDocument, parseDocument, type Doc } from './document.ts';
import { wirePoints } from './geometry.ts';
import { checkInvariants } from './invariants.ts';
import { freeEnds, touches } from './warnings.ts';

function ids(prefix = 'x'): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

const free = (x: number, y: number) => ({ kind: 'free' as const, at: { x, y } });
const run = (doc: Doc, ...cmds: ((d: Doc) => Doc)[]): Doc => {
  for (const c of cmds) {
    doc = c(doc);
    expect(checkInvariants(doc)).toEqual([]);
  }
  return doc;
};
const wire = (
  id: string,
  a: NewWire['a'],
  b: NewWire['b'],
  bends: NewWire['bends'] = [],
): NewWire => ({ id, a, b, bends });
const sameNet = (doc: Doc, ...wires: string[]): boolean => {
  const net = netFinder(doc);
  return new Set(wires.map((w) => net(wireKey(w)))).size === 1;
};

/** A horizontal wire h (0..4000 at y=1000) and a vertical wire v (x=2000, 0..2000) crossing it. */
function cross(): Doc {
  return run(
    newDocument(),
    addWire({ id: 'h', a: free(0, 1000), b: free(4000, 1000), bends: [] }),
    addWire({ id: 'v', a: free(2000, 0), b: free(2000, 2000), bends: [] }),
  );
}

describe('wire topology (ACCEPTANCE, stage 2)', () => {
  it('crossing without a node: two different nets, no touch warning', () => {
    const doc = cross();
    expect(sameNet(doc, 'h', 'v')).toBe(false);
    expect(doc.nodes).toHaveLength(0);
    expect(touches(doc)).toEqual([]);
  });

  it('T-branch: an end dropped on a wire splits it, makes a node, three branches in one net', () => {
    const base = run(
      newDocument(),
      addWire({ id: 'h', a: free(0, 1000), b: free(4000, 1000), bends: [] }),
    );
    const doc = run(
      base,
      connectWire(
        wire('t', free(2000, 3000), { kind: 'wire', wire: 'h', at: { x: 2000, y: 1000 } }),
        ids(),
      ),
    );
    expect(doc.nodes).toHaveLength(1);
    expect(doc.nodes[0]!.at).toEqual({ x: 2000, y: 1000 });
    expect(doc.wires).toHaveLength(3);
    expect(sameNet(doc, ...doc.wires.map((w) => w.id))).toBe(true);
    // The branch that was cancelled leaves the wire whole: the command is the only place that splits.
    expect(base.wires).toHaveLength(1);
  });

  it('explicit node on a crossing: four branches in one net', () => {
    const doc = run(cross(), placeJunction({ x: 2000, y: 1000 }, ids()));
    expect(doc.nodes).toHaveLength(1);
    expect(doc.wires).toHaveLength(4);
    expect(sameNet(doc, ...doc.wires.map((w) => w.id))).toBe(true);
    expect(touches(doc)).toEqual([]);
  });

  it('touch: coinciding coordinates without a link are flagged, nets differ', () => {
    const doc = run(
      newDocument(),
      addWire({ id: 'h', a: free(0, 1000), b: free(4000, 1000), bends: [] }),
      addWire({ id: 't', a: free(2000, 3000), b: free(2000, 1000), bends: [] }),
    );
    expect(sameNet(doc, 'h', 't')).toBe(false);
    expect(touches(doc)).toEqual([{ x: 2000, y: 1000 }]);
    // The node tool turns the touch into a connection.
    const joined = run(doc, placeJunction({ x: 2000, y: 1000 }, ids()));
    expect(touches(joined)).toEqual([]);
    expect(sameNet(joined, ...joined.wires.map((w) => w.id))).toBe(true);
  });

  it('touch: a free end lying on a pin is flagged until joined', () => {
    const c = circuitDoc();
    const doc = run(c, addWire({ id: 'z', a: free(4000, 9000), b: free(4000, 7500), bends: [] }));
    expect(touches(doc)).toEqual([{ x: 4000, y: 7500 }]);
    const joined = run(doc, placeJunction({ x: 4000, y: 7500 }, ids()));
    expect(touches(joined)).toEqual([]);
    expect(joined.nodes).toHaveLength(0);
    expect(joined.wires.find((w) => w.id === 'z')!.b).toEqual({
      kind: 'pin',
      part: 'gb1',
      pin: '+',
    });
  });

  it('deleting a branch of a degree-3 node: node disappears, wires merge, no dangling links', () => {
    const t = run(
      newDocument(),
      addWire({ id: 'h', a: free(0, 1000), b: free(4000, 1000), bends: [] }),
      connectWire(
        wire('t', free(2000, 3000), { kind: 'wire', wire: 'h', at: { x: 2000, y: 1000 } }),
        ids(),
      ),
    );
    const doc = run(t, deleteWire('t'));
    expect(doc.nodes).toHaveLength(0);
    expect(doc.wires).toHaveLength(1);
    expect(wirePoints(doc, doc.wires[0]!)).toEqual([
      { x: 0, y: 1000 },
      { x: 4000, y: 1000 },
    ]);
  });

  it('a node needs two conductors: the tool refuses a lone wire', () => {
    const doc = cross();
    expect(() => placeJunction({ x: 1000, y: 1000 }, ids())(doc)).toThrow();
    expect(() => placeJunction({ x: 9000, y: 9000 }, ids())(doc)).toThrow();
  });

  it('an end dropped on a free end of another wire: the two wires become one', () => {
    const doc = run(
      newDocument(),
      addWire({ id: 'h', a: free(0, 1000), b: free(4000, 1000), bends: [] }),
      connectWire(
        wire('t', free(4000, 3000), { kind: 'wire', wire: 'h', at: { x: 4000, y: 1000 } }),
        ids(),
      ),
    );
    expect(doc.nodes).toHaveLength(0);
    expect(doc.wires).toHaveLength(1);
    expect(freeEnds(doc)).toHaveLength(2);
  });

  it('both ends of a new wire on the same wire: two nodes, a parallel branch', () => {
    const doc = run(
      newDocument(),
      addWire({ id: 'h', a: free(0, 1000), b: free(4000, 1000), bends: [] }),
      connectWire(
        wire(
          'u',
          { kind: 'wire', wire: 'h', at: { x: 1000, y: 1000 } },
          { kind: 'wire', wire: 'h', at: { x: 3000, y: 1000 } },
          [
            { x: 1000, y: 2000 },
            { x: 3000, y: 2000 },
          ],
        ),
        ids(),
      ),
    );
    expect(doc.nodes).toHaveLength(2);
    expect(doc.wires).toHaveLength(4);
    // Removing one outer stub leaves a node of degree 2 → merge; the ring stays consistent.
    const stub = doc.wires.find((w) => w.a.kind === 'free' || w.b.kind === 'free')!;
    const less = run(doc, deleteWire(stub.id));
    expect(less.nodes).toHaveLength(1);
    // Removing the other stub closes a wire on itself: the ring keeps no node (plan, decision 5).
    const stub2 = less.wires.find((w) => w.a.kind === 'free' || w.b.kind === 'free')!;
    const ring = run(less, deleteWire(stub2.id));
    expect(ring.nodes).toHaveLength(0);
    expect(ring.wires).toHaveLength(1);
  });

  it('a wire from a pin to a wire, then deleting the part: ends are freed, nothing dangles', () => {
    const doc = run(
      circuitDoc(),
      connectWire(
        wire(
          't',
          { kind: 'pin', part: 'sa1', pin: '1' },
          {
            kind: 'wire',
            wire: 'w3',
            at: { x: 9250, y: 11000 },
          },
        ),
        ids(),
      ),
      deletePart('sa1'),
    );
    expect(doc.nodes).toHaveLength(1);
  });

  it('a stage 1 document (schema 1) migrates to the current schema', () => {
    const full = circuitDoc();
    // Stage 1 documents hold only the stage 1 symbols.
    const used = new Set(full.parts.map((p) => p.symbol));
    const v2 = {
      ...full,
      symbols: Object.fromEntries(Object.entries(full.symbols).filter(([k]) => used.has(k))),
    };
    const v1 = {
      schema: 1,
      title: v2.title,
      lang: v2.lang,
      page: v2.page,
      style: v2.style,
      symbols: Object.fromEntries(
        Object.entries(v2.symbols).map(([k, s]) => [k, { ...s, netFromValue: undefined }]),
      ),
      parts: v2.parts.map((p) => ({ ...p, labels: undefined })),
      wires: v2.wires,
      nodes: v2.nodes,
    };
    const doc = parseDocument(JSON.parse(JSON.stringify(v1)));
    expect(doc).toEqual(v2);
    expect(checkInvariants(doc)).toEqual([]);
    expect(() => parseDocument({ ...v1, schema: 99 })).toThrow();
    expect(() => parseDocument({ ...v1, schema: 0 })).toThrow();
  });
});

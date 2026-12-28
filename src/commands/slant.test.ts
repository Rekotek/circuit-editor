import { describe, expect, it } from 'vitest';
import { CommandError, movePart } from './commands.ts';
import { attachWireEnd, moveSegment, moveWireEnd } from './segment.ts';
import { connectWire, deleteWire, placeJunction, removeJunction } from './wires.ts';
import { snapAt } from '../editor/hit-test.ts';
import { EditorStore } from '../editor/store.ts';
import { previewPath } from '../editor/wire-tool.ts';
import { busBranchDoc, circuitDoc } from '../test-support/fixtures.ts';
import type { Point } from '../units/index.ts';
import { netsOf } from '../model/connectivity.ts';
import { NO_LABEL_OFFSETS, type Doc, type Wire } from '../model/document.ts';
import { wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { slideJunctions } from '../model/slide.ts';
import { nearestOnPath, passesThrough } from '../model/topology.ts';

/** Slanted wires (ADR-024): any angle, drawn with Option/Alt held. */

const pt = (x: number, y: number): Point => ({ x, y });

const lamp = (id: string, x: number, y: number): Doc['parts'][number] => ({
  id,
  symbol: 'lamp',
  x,
  y,
  rotation: 0,
  mirror: false,
  designator: id.toUpperCase(),
  value: '',
  labels: NO_LABEL_OFFSETS,
});

/** Two lamps: hl1 pins at (2000,3000) and (4000,3000); hl2 pins at (9000,8000) and (11000,8000). */
function twoLamps(wires: Wire[]): Doc {
  const base = circuitDoc();
  return { ...base, parts: [lamp('hl1', 3000, 3000), lamp('hl2', 10000, 8000)], wires, nodes: [] };
}

const slanted: Wire = {
  id: 's',
  a: { kind: 'pin', part: 'hl1', pin: '2' },
  b: { kind: 'pin', part: 'hl2', pin: '1' },
  bends: [],
};

const wire = (d: Doc, id: string): Wire => d.wires.find((w) => w.id === id)!;

describe('slanted wires (ADR-024)', () => {
  it('are valid in the model', () => {
    expect(checkInvariants(twoLamps([slanted]))).toEqual([]);
  });

  it('a moved part stretches a slanted wire: no corner is added', () => {
    const d = movePart('hl2', 1000, 500)(twoLamps([slanted]));
    expect(wire(d, 's').bends).toEqual([]);
    expect(wirePoints(d, wire(d, 's'))).toEqual([pt(4000, 3000), pt(10000, 8500)]);
    expect(checkInvariants(d)).toEqual([]);
  });

  it('an orthogonal segment stays orthogonal, the slanted one only changes slope', () => {
    const mixed: Wire = { ...slanted, bends: [pt(5000, 3000)] };
    const d = movePart('hl1', 0, 500)(twoLamps([mixed]));
    expect(wirePoints(d, wire(d, 's'))).toEqual([pt(4000, 3500), pt(5000, 3500), pt(9000, 8000)]);
  });

  it('a point of the grid on the slanted segment takes a T-branch', () => {
    const at = pt(6500, 5500);
    expect(passesThrough([pt(4000, 3000), pt(9000, 8000)], at)).toBe(true);
    let n = 0;
    const d = connectWire(
      {
        id: 't',
        a: { kind: 'free', at: pt(6500, 7000) },
        b: { kind: 'wire', wire: 's', at },
        bends: [],
      },
      () => `n${++n}`,
    )(twoLamps([slanted]));
    expect(checkInvariants(d)).toEqual([]);
    expect(d.nodes).toEqual([{ id: 'n1', at }]);
    expect(wire(d, 't').b).toEqual({ kind: 'node', node: 'n1' });
    expect(netsOf(d)).toEqual(netsOf(twoLamps([slanted])));
    expect(d.wires).toHaveLength(3);
  });

  it('a branch removed from a slanted wire leaves no hidden corner on it', () => {
    let n = 0;
    const newId = () => `n${++n}`;
    const at = pt(6500, 5500);
    const branched = connectWire(
      {
        id: 't',
        a: { kind: 'free', at: pt(6500, 7000) },
        b: { kind: 'wire', wire: 's', at },
        bends: [],
      },
      newId,
    )(twoLamps([slanted]));
    const d = deleteWire('t')(branched);
    expect(d.wires).toHaveLength(1);
    expect(d.wires[0]?.bends).toEqual([]);
    // A later move stretches the whole line, not half of it.
    const moved = movePart('hl2', 1000, 0)(d);
    expect(wirePoints(moved, moved.wires[0]!)).toEqual([pt(4000, 3000), pt(10000, 8000)]);
  });

  it('a junction removed from the crossing of two slanted wires leaves straight lines', () => {
    // A cross: hl1.2 (4000,3000) → hl2.1 (9000,8000) and (4000,8000) → (9000,3000), crossing at (6500,5500).
    const other: Wire = {
      id: 'o',
      a: { kind: 'free', at: pt(4000, 8000) },
      b: { kind: 'free', at: pt(9000, 3000) },
      bends: [],
    };
    let n = 0;
    const newId = () => `j${++n}`;
    const joined = placeJunction(pt(6500, 5500), newId)(twoLamps([slanted, other]));
    expect(joined.nodes).toHaveLength(1);
    const d = removeJunction({ kind: 'node', node: joined.nodes[0]!.id }, newId)(joined);
    expect(d.wires.map((w) => w.bends)).toEqual([[], []]);
    expect(checkInvariants(movePart('hl2', 1000, 0)(d))).toEqual([]);
  });

  it('a click off the grid points of a slanted segment snaps to its nearer end', () => {
    const path = [pt(4000, 3000), pt(9000, 7000)];
    expect(nearestOnPath(path, pt(5000, 3750))).toEqual(pt(4000, 3000));
    expect(nearestOnPath(path, pt(8500, 6500))).toEqual(pt(9000, 7000));
  });

  it('a slanted segment is not dragged across (ADR-019)', () => {
    expect(() => moveSegment('s', 0, 250, 0)(twoLamps([slanted]))).toThrow(CommandError);
  });

  it('a free end of a slanted segment is dragged without a corner', () => {
    const loose: Wire = { ...slanted, a: { kind: 'free', at: pt(1000, 6000) } };
    const d = moveWireEnd('s', 'a', pt(500, 7000))(twoLamps([loose]));
    expect(wirePoints(d, wire(d, 's'))).toEqual([pt(500, 7000), pt(9000, 8000)]);
  });

  it('two slanted branches at different slopes from one node are not "on top of" each other', () => {
    // Node n1 at (15000,10000); w1 leaves it at slope 1/2, w2 is attached at slope 3.
    const w1: Wire = {
      id: 'w1',
      a: { kind: 'node', node: 'n1' },
      b: { kind: 'free', at: pt(17000, 11000) },
      bends: [],
    };
    const w2: Wire = {
      id: 'w2',
      a: { kind: 'free', at: pt(15000, 10000) },
      b: { kind: 'free', at: pt(18000, 13000) },
      bends: [pt(16000, 13000)],
    };
    const d = attachWireEnd(
      'w2',
      'a',
      { kind: 'node', node: 'n1' },
      () => 'x',
    )(busBranchDoc([w1, w2]));
    expect(wirePoints(d, wire(d, 'w2'))[1]).toEqual(pt(16000, 13000));
    expect(checkInvariants(d)).toEqual([]);
  });

  it('a node with a slanted branch does not slide along the rail', () => {
    // "loop" reaches n1 along the rail, on top of "left": the node slides to its corner…
    const onRail: Wire = {
      id: 'loop',
      a: { kind: 'pin', part: 'hl1', pin: '2' },
      b: { kind: 'node', node: 'n1' },
      bends: [pt(12000, 3000), pt(12000, 10000)],
    };
    const plain = busBranchDoc();
    const base = { ...plain, wires: plain.wires.map((w) => (w.id === 'loop' ? onRail : w)) };
    expect(slideJunctions(base, new Set(['loop'])).nodes[0]?.at).toEqual(pt(12000, 10000));
    // …but not when one more wire leaves the node at a slant.
    const hook: Wire = {
      id: 'hook',
      a: { kind: 'node', node: 'n1' },
      b: { kind: 'free', at: pt(17000, 12000) },
      bends: [],
    };
    const withHook = { ...base, wires: [...base.wires, hook] };
    expect(slideJunctions(withHook, new Set(['loop'])).nodes[0]?.at).toEqual(pt(15000, 10000));
  });
});

describe('drawing a slanted leg', () => {
  it('near a slanted segment the cursor snaps only to a grid point on it', () => {
    const d = twoLamps([slanted]);
    const r = { pin: 100, wire: 80 };
    // (6500,5500) lies on the 45° line; (6250,5500) does not.
    expect(snapAt(d, pt(6510, 5490), pt(6500, 5500), r, true)?.at).toEqual(pt(6500, 5500));
    expect(snapAt(d, pt(6280, 5260), pt(6250, 5250), r, true)?.at).toEqual(pt(6250, 5250));
    expect(snapAt(d, pt(6300, 5320), pt(6250, 5250), r, true)?.at).toEqual(pt(6250, 5250));
    expect(snapAt(d, pt(6400, 5350), pt(6500, 5250), r, true)).toBeNull();
  });

  it('previewPath goes straight to the cursor with slant', () => {
    expect(previewPath([pt(0, 0)], pt(1000, 500), true)).toEqual([pt(0, 0), pt(1000, 500)]);
    expect(previewPath([pt(0, 0)], pt(1000, 500))).toEqual([pt(0, 0), pt(1000, 0), pt(1000, 500)]);
  });

  it('with Option/Alt held the store draws one straight wire from pin to pin', () => {
    let n = 0;
    const s = new EditorStore(twoLamps([]), { newId: () => `d${++n}`, checkInvariants: true });
    const R = { pin: 100, wire: 80, part: 100, text: 0 };
    s.setTool({ kind: 'wire' });
    s.pointerDown(pt(4000, 3000), R);
    s.pointerMove(pt(9000, 8000), R, { alt: true });
    expect(s.getState().slant).toBe(true);
    s.pointerDown(pt(9000, 8000), R, { alt: true });
    const [w] = s.getState().doc.wires;
    expect(w?.bends).toEqual([]);
    expect(w?.a).toEqual({ kind: 'pin', part: 'hl1', pin: '2' });
    expect(w?.b).toEqual({ kind: 'pin', part: 'hl2', pin: '1' });
  });

  it('Alt released: the next leg is orthogonal again', () => {
    let n = 0;
    const s = new EditorStore(twoLamps([]), { newId: () => `d${++n}`, checkInvariants: true });
    const R = { pin: 100, wire: 80, part: 100, text: 0 };
    s.setTool({ kind: 'wire' });
    s.pointerDown(pt(4000, 3000), R);
    s.setSlant(true);
    s.setSlant(false);
    s.pointerDown(pt(9000, 8000), R);
    expect(s.getState().doc.wires[0]?.bends).toHaveLength(1);
  });
});

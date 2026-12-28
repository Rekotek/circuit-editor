import { describe, expect, it } from 'vitest';
import { netFinder, netsOf, wireKey } from '../model/connectivity.ts';
import type { Doc, Wire } from '../model/document.ts';
import { pinPosition, wirePoints } from '../model/geometry.ts';
import { touches } from '../model/warnings.ts';
import { checkInvariants } from '../model/invariants.ts';
import { busBranchDoc as loopDoc, busBranchDoc } from '../test-support/fixtures.ts';
const busBranchDocWith = (w: Wire) => busBranchDoc([w]);
import { CommandError } from './commands.ts';
import { attachWireEnd, moveSegment, moveWireEnd } from './segment.ts';

const p = (x: number, y: number) => ({ x, y });
const sameNet = (d: Doc, ...wires: string[]): boolean => {
  const net = netFinder(d);
  return new Set(wires.map((w) => net(wireKey(w)))).size === 1;
};

const pts = (d: Doc, id: string) => {
  const w = d.wires.find((q) => q.id === id);
  if (!w) throw new Error(id);
  return wirePoints(d, w);
};
const node = (d: Doc) => d.nodes.find((n) => n.id === 'n1')?.at;
const nets = (d: Doc) =>
  netsOf(d)
    .map((n) => n.length)
    .sort();

describe('moveSegment: drag one segment of a wire across its axis', () => {
  it('vertical segment to the left: the corner follows, the T-junction slides along the bus', () => {
    const before = loopDoc();
    const d = moveSegment('loop', 1, -3000, 500)(before);
    expect(checkInvariants(d)).toEqual([]);
    expect(pts(d, 'loop')).toEqual([p(4000, 3000), p(12000, 3000), p(12000, 10000)]);
    expect(node(d)).toEqual(p(12000, 10000));
    expect(pts(d, 'left')).toEqual([p(0, 10000), p(12000, 10000)]);
    expect(pts(d, 'right')).toEqual([p(12000, 10000), p(20000, 10000)]);
    expect(nets(d)).toEqual(nets(before));
  });

  it('only the offset across the segment counts', () => {
    const d = moveSegment('loop', 1, 2000, 700)(loopDoc());
    expect(pts(d, 'loop')).toEqual([p(4000, 3000), p(17000, 3000), p(17000, 10000)]);
  });

  it('a zero offset across the segment returns the same document', () => {
    const doc = loopDoc();
    expect(moveSegment('loop', 1, 0, 900)(doc)).toBe(doc);
  });

  it('segment at a pin: the pin stays, a jog is inserted', () => {
    const before = loopDoc();
    const d = moveSegment('loop', 0, 0, -1000)(before);
    expect(checkInvariants(d)).toEqual([]);
    expect(pts(d, 'loop')).toEqual([p(4000, 3000), p(4000, 2000), p(15000, 2000), p(15000, 10000)]);
    expect(node(d)).toEqual(p(15000, 10000));
    expect(nets(d)).toEqual(nets(before));
  });

  it('a node that cannot slide (a branch across the bus) refuses the move', () => {
    const down: Wire = {
      id: 'down',
      a: { kind: 'node', node: 'n1' },
      b: { kind: 'free', at: p(15000, 14000) },
      bends: [],
    };
    expect(() => moveSegment('loop', 1, -3000, 0)(loopDoc([down]))).toThrow(CommandError);
  });

  it('a node at the end of the bus refuses the move past it', () => {
    // Past the bus's free end at x = 0 the node would leave the bus.
    expect(() => moveSegment('loop', 1, -16000, 0)(loopDoc())).toThrow(CommandError);
  });

  it('a neighbour shrunk to nothing disappears', () => {
    const d = moveSegment('loop', 1, -11000, 0)(loopDoc());
    expect(checkInvariants(d)).toEqual([]);
    expect(pts(d, 'loop')).toEqual([p(4000, 3000), p(4000, 10000)]);
    expect(node(d)).toEqual(p(4000, 10000));
  });

  it('a segment moved away and back gives the first path again', () => {
    const doc = loopDoc();
    const away = moveSegment('loop', 0, 0, -1000)(doc);
    const back = moveSegment('loop', 1, 0, 1000)(away);
    expect(checkInvariants(back)).toEqual([]);
    expect(pts(back, 'loop')).toEqual(pts(doc, 'loop'));
  });

  it('a path that doubles back on itself refuses the move', () => {
    const z: Wire = {
      id: 'z',
      a: { kind: 'pin', part: 'hl1', pin: '1' },
      bends: [p(2000, 6000), p(6000, 6000), p(6000, 8000)],
      b: { kind: 'free', at: p(1000, 8000) },
    };
    // y = 6000 down to 8000: the segment runs right, the next one back left over it.
    expect(() => moveSegment('z', 1, 0, 2000)(loopDoc([z]))).toThrow(CommandError);
  });

  it('a bus segment moved towards its branch is refused (the node does not ride the branch)', () => {
    expect(() => moveSegment('left', 0, 0, -1000)(loopDoc())).toThrow(CommandError);
  });

  it('a free end moves with its segment', () => {
    const d = moveSegment('left', 0, 0, 1000)(loopDoc());
    expect(checkInvariants(d)).toEqual([]);
    // The node end gets a jog; the free end moves.
    expect(pts(d, 'left')).toEqual([p(0, 11000), p(15000, 11000), p(15000, 10000)]);
  });
});

// Owner, 2026-11-23: dragging the free end of a wire back along it should shorten the wire, not
// start a new one (ADR-020).
describe('moveWireEnd: drag the free end of a wire', () => {
  // HL1 pin 2 is at (40, 30) mm; `hook` leaves it to the right, goes down and back left.
  const hook: Wire = {
    id: 'hook',
    a: { kind: 'pin', part: 'hl1', pin: '2' },
    b: { kind: 'free', at: p(6000, 6000) },
    bends: [p(8000, 3000), p(8000, 6000)],
  };
  const doc = () => busBranchDocWith(hook);

  it('back along a straight wire: shorter; forward: longer; the nets stay', () => {
    const before = loopDoc();
    const shorter = moveWireEnd('right', 'b', p(18000, 10000))(before);
    expect(checkInvariants(shorter)).toEqual([]);
    expect(pts(shorter, 'right')).toEqual([p(15000, 10000), p(18000, 10000)]);
    expect(nets(shorter)).toEqual(nets(before));
    const longer = moveWireEnd('right', 'b', p(25000, 10000))(before);
    expect(pts(longer, 'right')).toEqual([p(15000, 10000), p(25000, 10000)]);
    // End a works the same.
    const left = moveWireEnd('left', 'a', p(5000, 10000))(before);
    expect(pts(left, 'left')).toEqual([p(5000, 10000), p(15000, 10000)]);
  });

  it('off the axis of a straight wire: a corner, the segment at the node keeps its direction', () => {
    const d = moveWireEnd('right', 'b', p(18000, 8000))(loopDoc());
    expect(checkInvariants(d)).toEqual([]);
    expect(pts(d, 'right')).toEqual([p(15000, 10000), p(18000, 10000), p(18000, 8000)]);
  });

  it('a straight wire does not turn at its attached end', () => {
    // Past the node, on top of the bus.
    expect(() => moveWireEnd('right', 'b', p(12000, 10000))(loopDoc())).toThrow(CommandError);
    // Straight up from the node: the wire would leave it across the bus.
    expect(() => moveWireEnd('right', 'b', p(15000, 8000))(loopDoc())).toThrow(CommandError);
    // Onto the node itself: a point.
    expect(() => moveWireEnd('right', 'b', p(15000, 10000))(loopDoc())).toThrow(CommandError);
  });

  it('with corners: the end segment keeps its orientation, the corner before it slides', () => {
    const before = doc();
    const shorter = moveWireEnd('hook', 'b', p(7000, 6000))(before);
    expect(checkInvariants(shorter)).toEqual([]);
    expect(pts(shorter, 'hook')).toEqual([
      p(4000, 3000),
      p(8000, 3000),
      p(8000, 6000),
      p(7000, 6000),
    ]);
    const up = moveWireEnd('hook', 'b', p(6000, 5000))(before);
    expect(pts(up, 'hook')).toEqual([p(4000, 3000), p(8000, 3000), p(8000, 5000), p(6000, 5000)]);
    // Past the corner: the end segment turns round, the wire is still a hook.
    const past = moveWireEnd('hook', 'b', p(10000, 6000))(before);
    expect(pts(past, 'hook')).toEqual([
      p(4000, 3000),
      p(8000, 3000),
      p(8000, 6000),
      p(10000, 6000),
    ]);
    // Up to the first segment on the far side: the corners merge, the wire is straight.
    const right = busBranchDocWith({ ...hook, b: { kind: 'free', at: p(10000, 6000) } });
    const flat = moveWireEnd('hook', 'b', p(10000, 3000))(right);
    expect(pts(flat, 'hook')).toEqual([p(4000, 3000), p(10000, 3000)]);
    expect(nets(flat)).toEqual(nets(right));
  });

  it('with one corner: the segment at the pin does not turn back through the part', () => {
    const ell: Wire = { ...hook, bends: [p(8000, 3000)], b: { kind: 'free', at: p(8000, 6000) } };
    const d = busBranchDocWith(ell);
    // Sideways, still right of the pin: the corner slides along the first segment.
    expect(pts(moveWireEnd('hook', 'b', p(6000, 6000))(d), 'hook')).toEqual([
      p(4000, 3000),
      p(6000, 3000),
      p(6000, 6000),
    ]);
    // Past the pin: the first segment would run left, into the lamp.
    expect(() => moveWireEnd('hook', 'b', p(2000, 6000))(d)).toThrow(CommandError);
    // Onto the pin's x: the wire would leave the pin downwards, across the lead.
    expect(() => moveWireEnd('hook', 'b', p(4000, 6000))(d)).toThrow(CommandError);
  });

  it('moving an end onto a pin does not connect it: attachWireEnd does', () => {
    const before = loopDoc();
    const lamp = before.parts[0]!;
    const pin1 = pinPosition(before, lamp, '1');
    const d = moveWireEnd('left', 'a', { x: pin1.x, y: pin1.y })(before);
    expect(d.wires.find((w) => w.id === 'left')!.a).toEqual({ kind: 'free', at: pin1 });
    expect(touches(d).length).toBeGreaterThan(0);
  });

  it('a move that doubles the wire back on itself is refused', () => {
    // Up to y = 30 mm left of the corner: right along the first segment, then back left over it.
    expect(() => moveWireEnd('hook', 'b', p(6000, 3000))(doc())).toThrow(CommandError);
  });

  it('the same point returns the same document; an attached end is refused', () => {
    const before = loopDoc();
    expect(moveWireEnd('right', 'b', p(20000, 10000))(before)).toBe(before);
    expect(() => moveWireEnd('right', 'a', p(14000, 10000))(before)).toThrow(CommandError);
  });
});

// Owner, 2026-11-23: an end dragged onto a wire stayed loose and printed as a T without a dot.
// An end released on a wire, a pin or a node connects to it (ADR-020).
describe('attachWireEnd: the dragged end connects to what it is released on', () => {
  let n = 0;
  const newId = () => `t${++n}`;
  const hook: Wire = {
    id: 'hook',
    a: { kind: 'pin', part: 'hl1', pin: '2' },
    b: { kind: 'free', at: p(8000, 6000) },
    bends: [p(8000, 3000)],
  };

  it('on a point of another wire: a T-branch with a node, one net', () => {
    const moved = moveWireEnd('hook', 'b', p(8000, 10000))(busBranchDocWith(hook));
    const d = attachWireEnd(
      'hook',
      'b',
      { kind: 'wire', wire: 'left', at: p(8000, 10000) },
      newId,
    )(moved);
    expect(checkInvariants(d)).toEqual([]);
    const end = d.wires.find((w) => w.id === 'hook')!.b;
    expect(end.kind).toBe('node');
    expect(d.nodes.find((q) => end.kind === 'node' && q.id === end.node)?.at).toEqual(
      p(8000, 10000),
    );
    expect(pts(d, 'hook')).toEqual([p(4000, 3000), p(8000, 3000), p(8000, 10000)]);
    expect(sameNet(d, 'hook', 'left')).toBe(true);
    expect(touches(d)).toEqual([]);
  });

  it('on a pin: the end takes the pin', () => {
    const before = loopDoc();
    const lamp = before.parts[0]!;
    const pin1 = pinPosition(before, lamp, '1');
    const moved = moveWireEnd('left', 'a', pin1)(before);
    const d = attachWireEnd('left', 'a', { kind: 'pin', part: 'hl1', pin: '1' }, newId)(moved);
    expect(checkInvariants(d)).toEqual([]);
    expect(d.wires.find((w) => w.id === 'left')!.a).toEqual({ kind: 'pin', part: 'hl1', pin: '1' });
    expect(touches(d)).toEqual([]);
  });

  it('on the wire itself, or running on top of the target wire: refused', () => {
    const doc = loopDoc();
    expect(() =>
      attachWireEnd('right', 'b', { kind: 'wire', wire: 'right', at: p(20000, 10000) }, newId)(doc),
    ).toThrow(CommandError);
    const stub: Wire = {
      id: 'stub',
      a: { kind: 'free', at: p(22000, 10000) },
      b: { kind: 'free', at: p(25000, 10000) },
      bends: [],
    };
    const moved = moveWireEnd('stub', 'a', p(18000, 10000))(busBranchDocWith(stub));
    expect(() =>
      attachWireEnd(
        'stub',
        'a',
        { kind: 'wire', wire: 'right', at: p(18000, 10000) },
        newId,
      )(moved),
    ).toThrow(CommandError);
  });
});

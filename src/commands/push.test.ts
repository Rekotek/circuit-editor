import { describe, expect, it } from 'vitest';
import { netsOf } from '../model/connectivity.ts';
import type { Doc } from '../model/document.ts';
import { segments, wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import type { Point } from '../units/index.ts';
import { movePart } from './commands.ts';
import { moveSelection } from './group.ts';
import { MV, multivibrator } from './push-fixture.ts';

const p = (x: number, y: number): Point => ({ x, y });
const nodeAt = (d: Doc, id: string) => d.nodes.find((n) => n.id === id)?.at;
const pts = (d: Doc, id: string) => {
  const w = d.wires.find((q) => q.id === id);
  if (!w) throw new Error(id);
  return wirePoints(d, w);
};

/** Length of the stretch two orthogonal segments share on one line (0 when none). */
function shared([a, b]: [Point, Point], [c, d]: [Point, Point]): number {
  const lo = (u: number, v: number) => Math.min(u, v);
  const hi = (u: number, v: number) => Math.max(u, v);
  if (a.x === b.x && c.x === d.x && a.x === c.x && a.y !== b.y && c.y !== d.y)
    return Math.min(hi(a.y, b.y), hi(c.y, d.y)) - Math.max(lo(a.y, b.y), lo(c.y, d.y));
  if (a.y === b.y && c.y === d.y && a.y === c.y && a.x !== b.x && c.x !== d.x)
    return Math.min(hi(a.x, b.x), hi(c.x, d.x)) - Math.max(lo(a.x, b.x), lo(c.x, d.x));
  return 0;
}

/** Pairs of wires that run over each other for a positive length. */
function overlaps(d: Doc): string[] {
  const out: string[] = [];
  d.wires.forEach((w, i) => {
    for (const v of d.wires.slice(i + 1)) {
      const hit = segments(wirePoints(d, w)).some((s) =>
        segments(wirePoints(d, v)).some((t) => shared(s, t) > 0),
      );
      if (hit) out.push(`${w.id}/${v.id}`);
    }
  });
  return out;
}

const sel = (...ids: string[]) => ids.map((id) => ({ kind: 'part' as const, id }));
const ALL = Object.values(MV);

/** Nets as sorted sets of pin keys (node keys differ when a node is added). */
const pinNets = (d: Doc) =>
  netsOf(d)
    .map((n) => n.filter((k) => !k.startsWith('node:')).sort())
    .filter((n) => n.length > 0)
    .sort();

function sound(before: Doc, after: Doc): void {
  expect(checkInvariants(after)).toEqual([]);
  expect(overlaps(after)).toEqual([]);
  expect(pinNets(after)).toEqual(pinNets(before));
}

describe('a part moving towards a node pushes it along the wire (ADR-028)', () => {
  it('the author case: all parts under the rail go down 10 mm, the drawing keeps its shape', () => {
    const before = multivibrator();
    const d = moveSelection(sel(...ALL), 0, 1000)(before);
    sound(before, d);
    for (const id of ['X4DFShl9F7', 'oJBxM7z2sN', 'e5xhpJkYrJ', 'TInPacbhXt']) {
      expect(nodeAt(d, id)?.y).toBe(7750);
    }
    // The rail nodes stay: R3 and R4 move away from them.
    expect(nodeAt(d, 'Y_00GS1UZu')).toEqual(p(6500, 3000));
    expect(nodeAt(d, '3QUBwe4fOS')).toEqual(p(11750, 3000));
    // The ground node is a T on the bottom rail: VT2 pushes into it, it stays.
    expect(nodeAt(d, 'e-BWaZ3DhB')).toEqual(p(15500, 11500));
    expect(pts(d, '7Hs5Jv7MtH')).toEqual([p(2500, 7500), p(2500, 7750)]);
    expect(pts(d, 'YWVBBYt7Md')).toEqual([p(3750, 7750), p(2500, 7750)]);
  });

  it('the group moved down and a little aside: the nodes go with it', () => {
    for (const dx of [250, -250]) {
      const before = multivibrator();
      const d = moveSelection(sel(...ALL), dx, 1000)(before);
      sound(before, d);
      expect(nodeAt(d, 'X4DFShl9F7')).toEqual(p(2500 + dx, 7750));
      expect(nodeAt(d, 'TInPacbhXt')).toEqual(p(6500 + dx, 7750));
      expect(pts(d, 'YWVBBYt7Md')).toEqual([p(3750 + dx, 7750), p(2500 + dx, 7750)]);
    }
  });

  it("the author's second step: R3, R4, VT1, VT2 5 mm more — the pins stop short, the nodes stay", () => {
    const before = multivibrator();
    const first = moveSelection(sel(...ALL), 0, 1000)(before);
    const d = moveSelection(sel(MV.R3, MV.R4, MV.VT1, MV.VT2), 0, 500)(first);
    sound(before, d);
    expect(nodeAt(d, 'TInPacbhXt')).toEqual(p(6500, 7750));
    expect(pts(d, '-LlY0Ibf0G')).toEqual([p(6500, 7750), p(6500, 7500)]);
    expect(pts(d, 'lmOE3bEqoI')).toEqual([p(4750, 7750), p(6500, 7750)]);
  });

  it('one part pushed into its node: the node goes with it, the branch gets a corner', () => {
    const before = multivibrator();
    const d = movePart(MV.R1, 0, 500)(before);
    sound(before, d);
    expect(nodeAt(d, 'X4DFShl9F7')).toEqual(p(2500, 7250));
    expect(pts(d, '7Hs5Jv7MtH')).toEqual([p(2500, 7000), p(2500, 7250)]);
    expect(pts(d, 'PQW3I_bti2')).toEqual([p(2500, 7250), p(2500, 7750)]);
    expect(pts(d, 'YWVBBYt7Md')).toEqual([p(3750, 6750), p(3750, 7250), p(2500, 7250)]);
  });

  it('a push that would collapse the rail beyond the node is not made: the node stays', () => {
    // VT1's collector is 10 mm under the node: R1 pushed 10 mm would squeeze that wire to a point.
    const d = movePart(MV.R1, 0, 1000)(multivibrator());
    expect(checkInvariants(d)).toEqual([]);
    expect(nodeAt(d, 'X4DFShl9F7')).toEqual(p(2500, 6750));
  });

  it('a part moving away from its node leaves it: the wire gets longer', () => {
    const before = multivibrator();
    const d = movePart(MV.VT1, 0, 1000)(before);
    sound(before, d);
    expect(nodeAt(d, 'X4DFShl9F7')).toEqual(p(2500, 6750));
    expect(pts(d, 'PQW3I_bti2')).toEqual([p(2500, 6750), p(2500, 8750)]);
  });

  it('a node on a cross rail stays: the pushing wire only gets shorter', () => {
    const before = multivibrator();
    const d = movePart(MV.R3, 0, -500)(before);
    expect(checkInvariants(d)).toEqual([]);
    expect(nodeAt(d, 'Y_00GS1UZu')).toEqual(p(6500, 3000));
    expect(pts(d, 'trCuAX1vYR')).toEqual([p(6500, 3500), p(6500, 3000)]);
  });
});

describe('two wires on one pin that would run over each other get a node (ADR-028)', () => {
  it('VD2 down: a node on the rail above it, one wire down to the anode', () => {
    const before = multivibrator();
    const d = movePart(MV.VD2, 0, 1000)(before);
    sound(before, d);
    const node = d.nodes.find((n) => n.at.x === 15500 && n.at.y === 3000);
    expect(node).toBeDefined();
    const onAnode = d.wires.filter(
      (w) =>
        (w.a.kind === 'pin' && w.a.part === MV.VD2 && w.a.pin === 'A') ||
        (w.b.kind === 'pin' && w.b.part === MV.VD2 && w.b.pin === 'A'),
    );
    expect(onAnode).toHaveLength(1);
  });

  it('the same in a group move, and the same ids on every drag step', () => {
    const before = multivibrator();
    const a = moveSelection(sel(MV.VD2, MV.R2), 0, 500)(before);
    const b = moveSelection(sel(MV.VD2, MV.R2), 0, 500)(before);
    sound(before, a);
    expect(a).toEqual(b);
  });
});

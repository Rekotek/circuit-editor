import { describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog/index.ts';
import { netsOf } from '../model/connectivity.ts';
import { newDocument, NO_LABEL_OFFSETS, type Doc } from '../model/document.ts';
import { wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { movePart } from './commands.ts';
import { moveSelection } from './group.ts';
import { moveSegment } from './segment.ts';

const symbols = Object.fromEntries(CATALOG.map((s) => [s.id, s]));

/**
 * A vertical rail x = 10000 from (10000, 0) to (10000, 10000), split by node n1 at (10000, 5000).
 * Lamp HL1 at (13000, 5000): pin 1 at (12000, 5000) is wired straight to n1 (a T-branch).
 * Extra wires: `four` adds a fourth branch to the left of n1.
 */
function railDoc(four = false): Doc {
  return {
    ...newDocument(),
    symbols,
    parts: [
      {
        id: 'hl1',
        symbol: 'lamp',
        x: 13000,
        y: 5000,
        rotation: 0,
        mirror: false,
        designator: 'HL1',
        value: '',
        labels: NO_LABEL_OFFSETS,
      },
    ],
    nodes: [{ id: 'n1', at: { x: 10000, y: 5000 } }],
    wires: [
      {
        id: 'up',
        a: { kind: 'free', at: { x: 10000, y: 0 } },
        b: { kind: 'node', node: 'n1' },
        bends: [],
      },
      {
        id: 'down',
        a: { kind: 'node', node: 'n1' },
        b: { kind: 'free', at: { x: 10000, y: 10000 } },
        bends: [],
      },
      {
        id: 'lamp',
        a: { kind: 'pin', part: 'hl1', pin: '1' },
        b: { kind: 'node', node: 'n1' },
        bends: [],
      },
      ...(four
        ? [
            {
              id: 'left',
              a: { kind: 'node' as const, node: 'n1' },
              b: { kind: 'free' as const, at: { x: 7000, y: 5000 } },
              bends: [],
            },
          ]
        : []),
    ],
  };
}

const pts = (d: Doc, id: string) => {
  const w = d.wires.find((q) => q.id === id);
  if (!w) throw new Error(id);
  return wirePoints(d, w);
};
const node = (d: Doc) => d.nodes.find((n) => n.id === 'n1')?.at;
const p = (x: number, y: number) => ({ x, y });

describe('T-junction slides along a straight rail (SPEC §2.4, step 5)', () => {
  it('movePart: the node follows the branch instead of the branch running over the rail', () => {
    const before = railDoc();
    const d = movePart('hl1', 0, 2000)(before);
    expect(checkInvariants(d)).toEqual([]);
    expect(node(d)).toEqual(p(10000, 7000));
    expect(pts(d, 'lamp')).toEqual([p(12000, 7000), p(10000, 7000)]);
    expect(pts(d, 'up')).toEqual([p(10000, 0), p(10000, 7000)]);
    expect(pts(d, 'down')).toEqual([p(10000, 7000), p(10000, 10000)]);
    expect(netsOf(d)).toEqual(netsOf(before));
  });

  it('moveSelection: the same rule, moving towards the other side of the rail', () => {
    const d = moveSelection([{ kind: 'part', id: 'hl1' }], 0, -3000)(railDoc());
    expect(checkInvariants(d)).toEqual([]);
    expect(node(d)).toEqual(p(10000, 2000));
    expect(pts(d, 'lamp')).toEqual([p(12000, 2000), p(10000, 2000)]);
    expect(pts(d, 'up')).toEqual([p(10000, 0), p(10000, 2000)]);
    expect(pts(d, 'down')).toEqual([p(10000, 2000), p(10000, 10000)]);
  });

  it('the node stays when the corner would leave the rail segment', () => {
    const d = movePart('hl1', 0, 6000)(railDoc());
    expect(node(d)).toEqual(p(10000, 5000));
    expect(pts(d, 'lamp')).toEqual([p(12000, 11000), p(10000, 11000), p(10000, 5000)]);
  });

  it('the node stays when it is not on a straight rail (four branches)', () => {
    const d = movePart('hl1', 0, 2000)(railDoc(true));
    expect(node(d)).toEqual(p(10000, 5000));
    expect(pts(d, 'lamp')).toEqual([p(12000, 7000), p(10000, 7000), p(10000, 5000)]);
  });

  it('a schematic already broken by the old rule is repaired by the next nudge', () => {
    // The state the old rule left: the branch bends and runs on the rail into the old node.
    const broken: Doc = {
      ...railDoc(),
      parts: railDoc().parts.map((q) => ({ ...q, y: 7000 })),
      wires: railDoc().wires.map((w) => (w.id === 'lamp' ? { ...w, bends: [p(10000, 7000)] } : w)),
    };
    for (const [dx, dy, y] of [
      [500, 0, 7000],
      [0, 500, 7500],
    ] as const) {
      const d = movePart('hl1', dx, dy)(broken);
      expect(checkInvariants(d)).toEqual([]);
      expect(node(d)).toEqual(p(10000, y));
      expect(pts(d, 'lamp')).toEqual([p(12000 + dx, y), p(10000, y)]);
    }
  });

  it('the node does not slide onto a bend of the rail: the rail would run on the branch', () => {
    // The lower rail turns right at (10000, 7000), towards the lamp.
    const bent: Doc = {
      ...railDoc(),
      wires: railDoc().wires.map((w) =>
        w.id === 'down'
          ? { ...w, b: { kind: 'free' as const, at: p(14000, 7000) }, bends: [p(10000, 7000)] }
          : w,
      ),
    };
    const d = movePart('hl1', 0, 2000)(bent);
    expect(node(d)).toEqual(p(10000, 5000));
  });

  it('a move along the branch itself changes nothing at the node', () => {
    const d = movePart('hl1', 1000, 0)(railDoc());
    expect(node(d)).toEqual(p(10000, 5000));
    expect(pts(d, 'lamp')).toEqual([p(13000, 5000), p(10000, 5000)]);
  });
});

/**
 * The owner's ground (2026-11-24): a horizontal rail y = 11500 from a free end at x = 2000 to
 * node n1 at x = 9750, then on to a turn up at x = 15500. The ground hangs under n1.
 */
function groundDoc(): Doc {
  return {
    ...newDocument(),
    symbols,
    parts: [
      {
        id: 'g',
        symbol: 'ground',
        x: 9750,
        y: 11750,
        rotation: 0,
        mirror: false,
        designator: '',
        value: '',
        labels: NO_LABEL_OFFSETS,
      },
    ],
    nodes: [{ id: 'n1', at: { x: 9750, y: 11500 } }],
    wires: [
      {
        id: 'left',
        a: { kind: 'free', at: { x: 2000, y: 11500 } },
        b: { kind: 'node', node: 'n1' },
        bends: [],
      },
      {
        id: 'right',
        a: { kind: 'node', node: 'n1' },
        b: { kind: 'free', at: { x: 15500, y: 8000 } },
        bends: [{ x: 15500, y: 11500 }],
      },
      {
        id: 'gnd',
        a: { kind: 'pin', part: 'g', pin: 'gnd' },
        b: { kind: 'node', node: 'n1' },
        bends: [],
      },
    ],
  };
}

describe('T-junction slides up to the turn of the rail (owner, 2026-11-24)', () => {
  it('the ground moved past the turn: the node stops in the turn, nothing runs over the rail', () => {
    const before = groundDoc();
    const d = movePart('g', 9000, 0)(before);
    expect(checkInvariants(d)).toEqual([]);
    expect(node(d)).toEqual(p(15500, 11500));
    expect(pts(d, 'gnd')).toEqual([p(18750, 11750), p(18750, 11500), p(15500, 11500)]);
    expect(pts(d, 'left')).toEqual([p(2000, 11500), p(15500, 11500)]);
    expect(pts(d, 'right')).toEqual([p(15500, 11500), p(15500, 8000)]);
    expect(netsOf(d)).toEqual(netsOf(before));
  });

  it('the corner exactly in the turn, the wire leaving away from the rail: the node goes there', () => {
    const d = movePart('g', 5750, 0)(groundDoc());
    expect(checkInvariants(d)).toEqual([]);
    expect(node(d)).toEqual(p(15500, 11500));
    expect(pts(d, 'gnd')).toEqual([p(15500, 11750), p(15500, 11500)]);
    expect(pts(d, 'right')).toEqual([p(15500, 11500), p(15500, 8000)]);
  });

  it('dragging the ground wire past the turn (ADR-019) slides the node too, instead of a refusal', () => {
    const d = moveSegment('gnd', 0, 9000, 0)(groundDoc());
    expect(checkInvariants(d)).toEqual([]);
    expect(node(d)).toEqual(p(15500, 11500));
    expect(pts(d, 'gnd')).toEqual([
      p(9750, 11750),
      p(18750, 11750),
      p(18750, 11500),
      p(15500, 11500),
    ]);
  });

  it('a corner inside the rail segment still takes the node, as before', () => {
    const d = movePart('g', 4000, 0)(groundDoc());
    expect(node(d)).toEqual(p(13750, 11500));
    expect(pts(d, 'gnd')).toEqual([p(13750, 11750), p(13750, 11500)]);
  });
});

import fc from 'fast-check';
import { deleteWire } from './wires.ts';
import { describe, expect, it } from 'vitest';
import { getSymbol } from '../catalog/index.ts';
import { netsOf } from '../model/connectivity.ts';
import { newDocument, type Doc } from '../model/document.ts';
import {
  findPart,
  isPinJoint,
  isOrthogonalPath,
  partTransform,
  pinPosition,
  wirePoints,
} from '../model/geometry.ts';
import { apply } from '../units/index.ts';
import { checkInvariants } from '../model/invariants.ts';
import { CIRCUIT_NETS, circuitDoc, netsUpToPins } from '../test-support/fixtures.ts';
import {
  addPart,
  addWire,
  CommandError,
  deletePart,
  mirrorPart,
  movePart,
  rotatePart,
  setBase,
  setDesignator,
  setValue,
  transformPart,
  type Command,
} from './commands.ts';
import { History } from './history.ts';

const valid = (d: Doc) => expect(checkInvariants(d)).toEqual([]);

describe('commands', () => {
  it('addPart: snapshot, smallest free designator, default value', () => {
    let d = circuitDoc();
    d = addPart(getSymbol('lamp'), { x: 20000, y: 5000, rotation: 0, mirror: false }, 'hl2')(d);
    const p = findPart(d, 'hl2');
    expect(p.designator).toBe('HL2');
    expect(p.value).toBe('');
    expect(d.symbols['lamp']).toBeDefined();
    d = addPart(getSymbol('ground'), { x: 20000, y: 10000, rotation: 0, mirror: false }, 'g2')(d);
    expect(findPart(d, 'g2').designator).toBeNull();
    valid(d);
  });

  it('moving and rotating the lamp keeps wires attached, orthogonal and the nets the same', () => {
    let d = circuitDoc();
    d = movePart('hl1', 500, 250)(d);
    valid(d);
    d = rotatePart('hl1')(d);
    valid(d);
    expect(netsOf(d)).toEqual(CIRCUIT_NETS);
    const hl = findPart(d, 'hl1');
    for (const w of d.wires) expect(isOrthogonalPath(wirePoints(d, w))).toBe(true);
    const w2 = d.wires.find((w) => w.id === 'w2')!;
    const pts = wirePoints(d, w2);
    expect(pts[pts.length - 1]).toEqual(pinPosition(d, hl, '1'));
  });

  it('mirror X / Y of a part turned by 90° reflects it on the sheet about its origin', () => {
    const local = { x: 300, y: -325 }; // switch blade tip: off both axes
    const at = (d: Doc) => {
      const sa = findPart(d, 'sa1');
      const q = apply(partTransform(sa), local);
      return { x: q.x - sa.x, y: q.y - sa.y };
    };
    for (const turns of [0, 1, 2, 3]) {
      let d = circuitDoc();
      for (let i = 0; i < turns; i++) d = rotatePart('sa1')(d);
      const before = at(d);
      expect(at(mirrorPart('sa1', 'x')(d))).toEqual({ x: -before.x + 0, y: before.y });
      expect(at(mirrorPart('sa1', 'y')(d))).toEqual({ x: before.x, y: -before.y + 0 });
      valid(mirrorPart('sa1', 'x')(d));
    }
  });

  it('deletePart turns its wire ends into free ends at the same spot', () => {
    const d0 = circuitDoc();
    const at = pinPosition(d0, findPart(d0, 'sa1'), '1');
    const d = deletePart('sa1')(d0);
    valid(d);
    const w1 = d.wires.find((w) => w.id === 'w1')!;
    expect(w1.b).toEqual({ kind: 'free', at });
  });

  it('addWire normalises corners and rejects bad wires', () => {
    let d = circuitDoc();
    d = deleteWire('w2')(d);
    d = addWire({
      id: 'w9',
      a: { kind: 'pin', part: 'sa1', pin: '2' },
      b: { kind: 'pin', part: 'hl1', pin: '1' },
      bends: [
        { x: 12000, y: 5000 },
        { x: 14000, y: 5000 },
      ],
    })(d);
    expect(d.wires.find((w) => w.id === 'w9')!.bends).toEqual([{ x: 14000, y: 5000 }]);
    expect(netsOf(d)).toEqual(CIRCUIT_NETS);
    const same = { kind: 'pin', part: 'sa1', pin: '2' } as const;
    expect(() => addWire({ id: 'x', a: same, b: same, bends: [] })(d)).toThrow(CommandError);
    // A slanted wire is allowed (ADR-024).
    const slant = addWire({
      id: 'x',
      a: same,
      b: { kind: 'pin', part: 'hl1', pin: '2' },
      bends: [],
    })(d);
    expect(checkInvariants(slant)).toEqual([]);
  });

  it('setDesignator rejects a taken or empty designator', () => {
    const d = circuitDoc();
    expect(() => setDesignator('hl1', 'SA1')(d)).toThrow(
      expect.objectContaining({ code: 'designator-taken' }),
    );
    expect(() => setDesignator('hl1', '  ')(d)).toThrow(
      expect.objectContaining({ code: 'designator-empty' }),
    );
    expect(findPart(setDesignator('hl1', 'HL7')(d), 'hl1').designator).toBe('HL7');
  });

  it('a move that collapses a wire with a free end to a point is rejected', () => {
    let d = addPart(
      getSymbol('resistor'),
      { x: 2000, y: 2000, rotation: 0, mirror: false },
      'a',
    )(newDocument());
    d = addWire({
      id: 'w',
      a: { kind: 'pin', part: 'a', pin: '2' },
      b: { kind: 'free', at: { x: 5000, y: 2000 } },
      bends: [],
    })(d);
    expect(() => movePart('a', 2000, 0)(d)).toThrow(
      expect.objectContaining({ code: 'degenerate-wire' }),
    );
  });

  it('a move that collapses a pin-to-pin wire makes a joint (ADR-022)', () => {
    const d = circuitDoc();
    // w4 runs GB1 "−" (6000,7500) → (7500,7500) → ground (7500,11500). Put the ground pin on GB1 "−".
    const next = transformPart('gnd1', { x: 6000, y: 7500, rotation: 0, mirror: false })(d);
    expect(checkInvariants(next)).toEqual([]);
    expect(
      isPinJoint(
        next,
        next.wires.find((w) => w.id === 'w4')!,
      ),
    ).toBe(true);
  });
});

describe('history', () => {
  it('undo/redo restore the document byte for byte, one step per command', () => {
    const h = new History(circuitDoc());
    const cmds: Command[] = [
      movePart('hl1', 500, 250),
      rotatePart('hl1'),
      mirrorPart('sa1', 'x'),
      setBase(70),
      setValue('gb1', '9 В'),
      deleteWire('w4'),
      deletePart('gnd1'),
    ];
    const states = [JSON.stringify(h.doc)];
    for (const c of cmds) {
      h.run(c);
      states.push(JSON.stringify(h.doc));
    }
    for (let i = states.length - 2; i >= 0; i--) {
      expect(h.undo()).toBe(true);
      expect(JSON.stringify(h.doc)).toBe(states[i]);
    }
    expect(h.undo()).toBe(false);
    for (let i = 1; i < states.length; i++) {
      expect(h.redo()).toBe(true);
      expect(JSON.stringify(h.doc)).toBe(states[i]);
    }
  });

  it('a rejected command leaves history unchanged', () => {
    const h = new History(circuitDoc());
    expect(() => h.run(setDesignator('hl1', 'SA1'))).toThrow();
    expect(h.canUndo).toBe(false);
  });

  // A move keeps the nets exactly; a rotation or a mirror keeps them up to the pins of the
  // turned part (ADR-023). Each step is compared with the document before it.
  it('property: random command sequences keep the invariants; moves keep the nets', () => {
    const ids = ['gb1', 'sa1', 'hl1', 'gnd1'] as const;
    const grid = fc.integer({ min: -6, max: 6 }).map((v) => v * 250);
    type Step = { cmd: Command; turned?: string };
    const moveCmd: fc.Arbitrary<Step> = fc.oneof(
      fc
        .tuple(fc.constantFrom(...ids), grid, grid)
        .map(([id, dx, dy]) => ({ cmd: movePart(id, dx, dy) })),
      fc.constantFrom(...ids).map((id) => ({ cmd: rotatePart(id), turned: id })),
      fc
        .tuple(fc.constantFrom(...ids), fc.constantFrom('x' as const, 'y' as const))
        .map(([id, a]) => ({ cmd: mirrorPart(id, a), turned: id })),
    );
    const anyCmd: fc.Arbitrary<Step> = fc.oneof(
      moveCmd,
      fc.constantFrom(...ids).map((id) => ({ cmd: deletePart(id) })),
      fc.constantFrom('w1', 'w2', 'w3', 'w4').map((id) => ({ cmd: deleteWire(id) })),
      fc.integer({ min: 10, max: 150 }).map((b) => ({ cmd: setBase(b) })),
    );
    const run = (steps: Step[], keepNets: boolean) => {
      let d = circuitDoc();
      expect(netsOf(d)).toEqual(CIRCUIT_NETS);
      for (const s of steps) {
        const before = d;
        try {
          d = s.cmd(d);
        } catch (e) {
          if (!(e instanceof CommandError)) throw e;
        }
        valid(d);
        if (!keepNets) continue;
        if (!s.turned) expect(netsOf(d)).toEqual(netsOf(before));
        else {
          const turned = new Set([s.turned]);
          expect(netsUpToPins(netsOf(d), turned)).toEqual(netsUpToPins(netsOf(before), turned));
        }
      }
    };
    fc.assert(
      fc.property(fc.array(moveCmd, { maxLength: 15 }), (cmds) => run(cmds, true)),
      { numRuns: 300 },
    );
    fc.assert(
      fc.property(fc.array(anyCmd, { maxLength: 15 }), (cmds) => run(cmds, false)),
      { numRuns: 300 },
    );
  });
});

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CATALOG, elementsLike } from '../catalog/index.ts';
import { copySelection } from '../model/clipboard.ts';
import { netsOf } from '../model/connectivity.ts';
import { netsUpToPins } from '../test-support/fixtures.ts';
import { newDocument, parseDocument, PLAIN_TEXT, type Doc } from '../model/document.ts';
import { isSlanted, pinPosition, segments, symbolOf, wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import type { Selection } from '../model/selection.ts';
import { touches } from '../model/warnings.ts';
import {
  addPart,
  CommandError,
  deletePart,
  mirrorPart,
  movePart,
  rotatePart,
  setDesignator,
  setValue,
  type Command,
} from './commands.ts';
import { deleteSelection, moveSelection, paste } from './group.ts';
import { History } from './history.ts';
import { addText, setLabelOffset, updateText } from './sheet.ts';
import { connectWire, deleteWire, placeJunction, type WireTarget } from './wires.ts';

/**
 * ACCEPTANCE «Инварианты»: random command sequences never break the model invariants, a refused
 * command changes nothing, undo of everything gives back the starting serialisation and redo of
 * everything the final one. Moves keep the nets; rotations and mirrors keep them up to the pins of
 * the turned part (ADR-023).
 */

/** Slanted segments in the document (ADR-024). */
const slantedCount = (doc: Doc): number =>
  doc.wires.reduce(
    (n, w) => n + segments(wirePoints(doc, w)).filter(([p, q]) => isSlanted(p, q)).length,
    0,
  );

/** An abstract step: indices are resolved against the document the step meets. */
type Step =
  | { t: 'add'; sym: number; x: number; y: number }
  | { t: 'wire'; a: number; b: number; bend: boolean; slant: boolean }
  | { t: 'junction'; i: number }
  | { t: 'move'; i: number; dx: number; dy: number }
  | { t: 'rotate'; i: number }
  | { t: 'mirror'; i: number; axis: 'x' | 'y' }
  | { t: 'delPart'; i: number }
  | { t: 'delWire'; i: number }
  | { t: 'groupMove'; mask: number; dx: number; dy: number }
  | { t: 'groupDel'; mask: number }
  | { t: 'dup'; mask: number }
  | { t: 'value'; i: number; text: string }
  | { t: 'designator'; i: number; n: number }
  | { t: 'label'; i: number; dx: number; dy: number }
  | { t: 'text'; x: number; y: number }
  | { t: 'resize'; i: number; w: number };

const grid = (n: number) => fc.integer({ min: 0, max: n }).map((v) => v * 250);
const delta = fc.integer({ min: -4, max: 4 }).map((v) => v * 250);
const idx = fc.nat({ max: 40 });
const mask = fc.nat({ max: 0xffff });

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ t: fc.constant('add' as const), sym: idx, x: grid(12), y: grid(8) }),
  },
  {
    weight: 12,
    arbitrary: fc.record({
      t: fc.constant('wire' as const),
      a: idx,
      b: idx,
      bend: fc.boolean(),
      // One wire in four goes straight at any angle (ADR-024).
      slant: fc.nat({ max: 3 }).map((v) => v === 0),
    }),
  },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('junction' as const), i: idx }) },
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant('move' as const), i: idx, dx: delta, dy: delta }),
  },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('rotate' as const), i: idx }) },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant('mirror' as const),
      i: idx,
      axis: fc.constantFrom('x' as const, 'y' as const),
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('delPart' as const), i: idx }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constant('delWire' as const), i: idx }) },
  {
    weight: 3,
    arbitrary: fc.record({ t: fc.constant('groupMove' as const), mask, dx: delta, dy: delta }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('groupDel' as const), mask }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant('dup' as const), mask }) },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('value' as const),
      i: idx,
      text: fc.constantFrom('', '10к', '+5V', 'GND', 'A'),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('designator' as const),
      i: idx,
      n: fc.integer({ min: 1, max: 4 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constant('label' as const), i: idx, dx: delta, dy: delta }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant('text' as const), x: grid(12), y: grid(8) }) },
  {
    weight: 1,
    arbitrary: fc.record({
      t: fc.constant('resize' as const),
      i: idx,
      w: fc.integer({ min: 0, max: 30 }).map((v) => v * 250),
    }),
  },
);

const pick = <T>(list: readonly T[], i: number): T | undefined =>
  list.length === 0 ? undefined : list[i % list.length];

/** Every place a wire end can be dropped on: pins, nodes, free ends, wire corners and midpoints, empty spots. */
function targets(doc: Doc): WireTarget[] {
  const out: WireTarget[] = [];
  for (const p of doc.parts)
    for (const pin of symbolOf(doc, p).pins) out.push({ kind: 'pin', part: p.id, pin: pin.id });
  for (const n of doc.nodes) out.push({ kind: 'node', node: n.id });
  for (const w of doc.wires) {
    const pts = wirePoints(doc, w);
    for (const at of pts) out.push({ kind: 'wire', wire: w.id, at });
    // Midpoints of every segment, twice: T-branches should be common.
    for (let i = 1; i < pts.length; i++) {
      const [p, q] = [pts[i - 1]!, pts[i]!];
      const mid = {
        x: Math.round((p.x + q.x) / 500) * 250,
        y: Math.round((p.y + q.y) / 500) * 250,
      };
      out.push({ kind: 'wire', wire: w.id, at: mid }, { kind: 'wire', wire: w.id, at: mid });
    }
  }
  for (const at of [
    { x: 250, y: 250 },
    { x: 3000, y: 250 },
    { x: 250, y: 2000 },
  ])
    out.push({ kind: 'free', at });
  return out;
}

function targetPoint(doc: Doc, t: WireTarget): { x: number; y: number } {
  switch (t.kind) {
    case 'pin':
      return pinPosition(
        doc,
        doc.parts.find((p) => p.id === t.part)!,
        t.pin,
      );
    case 'node':
      return doc.nodes.find((n) => n.id === t.node)!.at;
    case 'free':
    case 'wire':
      return t.at;
  }
}

function selection(doc: Doc, mask: number): Selection {
  const all: Selection = [
    ...doc.parts.map((p) => ({ kind: 'part' as const, id: p.id })),
    ...doc.wires.map((w) => ({ kind: 'wire' as const, id: w.id })),
    ...doc.texts.map((t) => ({ kind: 'text' as const, id: t.id })),
  ];
  return all.filter((_, i) => ((mask >> (i % 16)) & 1) === 1);
}

function command(
  doc: Doc,
  s: Step,
  newId: () => string,
): { cmd: Command; keepsNets: boolean; turned?: string; reroutes?: boolean } | null {
  const part = 'i' in s ? pick(doc.parts, s.i) : undefined;
  switch (s.t) {
    case 'add': {
      const sym = pick(CATALOG, s.sym)!;
      return {
        cmd: addPart(
          sym,
          { x: s.x, y: s.y, rotation: 0, mirror: false },
          newId(),
          elementsLike(sym),
        ),
        keepsNets: false,
      };
    }
    case 'wire': {
      const all = targets(doc);
      const a = pick(all, s.a);
      const b = pick(all, s.b);
      if (!a || !b) return null;
      const p = targetPoint(doc, a);
      const q = targetPoint(doc, b);
      const bends =
        s.slant || p.x === q.x || p.y === q.y
          ? []
          : [s.bend ? { x: q.x, y: p.y } : { x: p.x, y: q.y }];
      return { cmd: connectWire({ id: newId(), a, b, bends }, newId), keepsNets: false };
    }
    case 'junction': {
      const spots = [...touches(doc), ...doc.wires.flatMap((w) => wirePoints(doc, w))];
      const at = pick(spots, s.i);
      return at ? { cmd: placeJunction(at, newId), keepsNets: false } : null;
    }
    case 'move':
      return part ? { cmd: movePart(part.id, s.dx, s.dy), keepsNets: true, reroutes: true } : null;
    case 'rotate':
      return part
        ? { cmd: rotatePart(part.id), keepsNets: false, turned: part.id, reroutes: true }
        : null;
    case 'mirror':
      return part
        ? { cmd: mirrorPart(part.id, s.axis), keepsNets: false, turned: part.id, reroutes: true }
        : null;
    case 'delPart':
      return part ? { cmd: deletePart(part.id), keepsNets: false } : null;
    case 'delWire': {
      const w = pick(doc.wires, s.i);
      return w ? { cmd: deleteWire(w.id), keepsNets: false } : null;
    }
    case 'groupMove':
      return {
        cmd: moveSelection(selection(doc, s.mask), s.dx, s.dy),
        keepsNets: true,
        reroutes: true,
      };
    case 'groupDel':
      return { cmd: deleteSelection(selection(doc, s.mask)), keepsNets: false };
    case 'dup':
      return {
        cmd: paste(
          copySelection(doc, selection(doc, s.mask)),
          { x: 500, y: 500 },
          newId,
          elementsLike,
        ),
        keepsNets: false,
      };
    case 'value':
      return part ? { cmd: setValue(part.id, s.text), keepsNets: false } : null;
    case 'designator':
      return part?.designator != null
        ? {
            cmd: setDesignator(
              part.id,
              `${part.designator.replace(/\d+$/, '')}${s.n}`,
              symbolOf(doc, part).unit ? elementsLike(symbolOf(doc, part)) : [],
            ),
            // Turning DD1.1 into DD1.2 drops its unwired supply pins from the pin list.
            keepsNets: symbolOf(doc, part).unit === undefined,
          }
        : null;
    case 'label':
      return part
        ? { cmd: setLabelOffset(part.id, 'value', { x: s.dx, y: s.dy }), keepsNets: true }
        : null;
    case 'text':
      return {
        cmd: addText({
          id: newId(),
          x: s.x,
          y: s.y,
          w: 4000,
          h: 1500,
          text: 'Kā darbojas šī shēma? 220 Ω',
          ...PLAIN_TEXT,
        }),
        keepsNets: true,
      };
    case 'resize': {
      const t = pick(doc.texts, s.i);
      return t ? { cmd: updateText(t.id, { w: s.w }), keepsNets: true } : null;
    }
  }
}

describe('random command sequences', () => {
  it('keep the invariants; refused commands change nothing; undo/redo restore the serialisation', () => {
    const seen = { applied: 0, refused: 0, nodes: 0, slanted: 0 };
    fc.assert(
      fc.property(fc.array(step, { minLength: 40, maxLength: 80 }), (steps) => {
        let n = 0;
        const newId = () => `i${++n}`;
        const start = newDocument();
        const history = new History(start);
        const initial = JSON.stringify(start);
        const snapshots: string[] = [];
        for (const s of steps) {
          const before = history.doc;
          const beforeJson = JSON.stringify(before);
          const c = command(before, s, newId);
          if (!c) continue;
          try {
            history.run(c.cmd);
          } catch (e) {
            if (!(e instanceof CommandError)) throw e;
            seen.refused++;
            expect(history.doc).toBe(before);
          }
          // Commands never mutate their input.
          expect(JSON.stringify(before)).toBe(beforeJson);
          const doc = history.doc;
          if (doc === before) continue;
          seen.applied++;
          seen.nodes += doc.nodes.length;
          expect(checkInvariants(doc)).toEqual([]);
          if (c.keepsNets) expect(netsOf(doc)).toEqual(netsOf(before));
          // Re-routing never turns an orthogonal segment into a slanted one (ADR-024).
          if (c.reroutes) expect(slantedCount(doc)).toBeLessThanOrEqual(slantedCount(before));
          seen.slanted += slantedCount(doc);
          if (c.turned) {
            const turned = new Set([c.turned]);
            expect(netsUpToPins(netsOf(doc), turned)).toEqual(netsUpToPins(netsOf(before), turned));
          }
          const json = JSON.stringify(doc);
          // What is saved can be opened again.
          expect(JSON.stringify(parseDocument(JSON.parse(json)))).toBe(json);
          snapshots.push(json);
        }
        const final = JSON.stringify(history.doc);
        for (let i = snapshots.length - 1; i >= 0; i--) {
          expect(JSON.stringify(history.doc)).toBe(snapshots[i]);
          expect(history.undo()).toBe(true);
        }
        expect(history.canUndo).toBe(false);
        expect(JSON.stringify(history.doc)).toBe(initial);
        while (history.redo());
        expect(JSON.stringify(history.doc)).toBe(final);
      }),
      { numRuns: 200, seed: 20261122 },
    );
    // The generator must really reach topology changes, not only refusals.
    expect(seen.applied).toBeGreaterThan(1000);
    expect(seen.nodes).toBeGreaterThan(1000);
    expect(seen.refused).toBeGreaterThan(100);
    expect(seen.slanted).toBeGreaterThan(500);
    // About 3 s alone since the catalog got ICs and modules (documents carry bigger snapshots);
    // the default 5 s is not enough when the whole suite runs in parallel.
  }, 30_000);
});

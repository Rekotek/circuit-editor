import { describe, expect, it } from 'vitest';
import { EXAMPLES } from '../examples/index.ts';
import { copySelection, pasteClip } from '../model/clipboard.ts';
import { netsOf } from '../model/connectivity.ts';
import type { Doc } from '../model/document.ts';
import { Builder, tee } from '../examples/builder.ts';
import {
  endPosition,
  findPart,
  isPinJoint,
  partBounds,
  pinOutward,
  pinPosition,
  wirePoints,
} from '../model/geometry.ts';
import type { PartScale } from '../model/part-size.ts';
import { checkInvariants } from '../model/invariants.ts';
import { circuitDoc, circuitWithNode } from '../test-support/fixtures.ts';
import { CommandError, setPartScale, transformPart } from './commands.ts';
import { clipAtScale, paste } from './group.ts';

const example = (file: string): Doc => {
  const e = EXAMPLES.find((x) => x.file === file);
  if (!e) throw new Error(file);
  return e.build();
};

/** Every wire end on a pin sits on that pin. */
function endsOnPins(doc: Doc): void {
  for (const w of doc.wires)
    for (const e of [w.a, w.b])
      if (e.kind === 'pin')
        expect(endPosition(doc, e)).toEqual(pinPosition(doc, findPart(doc, e.part), e.pin));
}

/**
 * The author's case (2026-11-26): three lamps in parallel between two rails 17.5 mm apart (pins
 * 7.5 mm from the rails), a switch and a battery whose «+» runs up to a corner 7.5 mm away.
 */
function parallelLamps(): Doc {
  return new Builder()
    .title('Параллельно')
    .part('HL1', 'lamp', 3000, 5000, 90)
    .part('HL2', 'lamp', 5250, 5000, 90)
    .part('HL3', 'lamp', 7250, 5000, 90)
    .part('SA1', 'switch-spst', 10000, 3250)
    .part('GB1', 'battery-pack', 14000, 5000, 90, '4,5 В')
    .wire('HL1.1', 'SA1.1', [3000, 3250])
    .wire('HL2.1', tee(5250, 3250))
    .wire('HL3.1', tee(7250, 3250))
    .wire('SA1.2', 'GB1.+', [14000, 3250])
    .wire('HL1.2', 'HL3.2', [3000, 6750], [7250, 6750])
    .wire('HL2.2', tee(5250, 6750))
    .wire('GB1.-', tee(4000, 6750), [14000, 9000], [4000, 9000]).doc;
}

const refusal = (run: () => unknown): CommandError => {
  try {
    run();
  } catch (e) {
    if (e instanceof CommandError) return e;
    throw e;
  }
  throw new Error('not refused');
};

const byDesignator = (doc: Doc, d: string) => {
  const p = doc.parts.find((q) => q.designator === d);
  if (!p) throw new Error(d);
  return p;
};

/** A wire end that leaves its pin back along the lead (the wire would stick out over it). */
function backOverLeads(doc: Doc): string[] {
  const out: string[] = [];
  for (const w of doc.wires) {
    if (isPinJoint(doc, w)) continue;
    const pts = wirePoints(doc, w);
    for (const [e, p, q] of [
      [w.a, pts[0], pts[1]],
      [w.b, pts[pts.length - 1], pts[pts.length - 2]],
    ] as const) {
      if (e.kind !== 'pin' || !p || !q || pts.length < 3) continue;
      const u = pinOutward(doc, findPart(doc, e.part), e.pin);
      if ((q.x - p.x) * u.x + (q.y - p.y) * u.y < 0) out.push(`${w.id}:${e.part}`);
    }
  }
  return out;
}

describe('setPartScale (ADR-031)', () => {
  const cases: [string, () => Doc, readonly PartScale[]][] = [
    ['circuit', circuitDoc, [125, 150, 175, 200]],
    ['circuit with a node', circuitWithNode, [125, 150, 175, 200]],
    ['parallel lamps', parallelLamps, [125, 150, 175]],
    ['NE555 example', () => example('ne555-flasher'), [125]],
    ['branches example', () => example('branches-and-node'), [125, 150]],
    ['ATtiny85 example', () => example('attiny85-led-button'), [125, 150, 175]],
  ];
  for (const [name, make, scales] of cases)
    for (const scale of scales)
      it(`${name} at ${scale} %: same nets, valid, wires on their pins, nothing sticks out; back to 100 %`, () => {
        const doc = make();
        const big = setPartScale(scale)(doc);
        expect(big.style.partScale).toBe(scale);
        expect(checkInvariants(big)).toEqual([]);
        expect(netsOf(big)).toEqual(netsOf(doc));
        endsOnPins(big);
        expect(backOverLeads(big)).toEqual([]);
        // Back to 100 % is never refused, and the document is valid again.
        const back = setPartScale(100)(big);
        expect(checkInvariants(back)).toEqual([]);
        expect(netsOf(back)).toEqual(netsOf(doc));
      });

  it('a lamp grows: its box at 200 % is twice as large', () => {
    const doc = circuitDoc();
    const hl = findPart(doc, 'hl1');
    const box = (d: Doc) => partBounds(d, hl);
    const a = box(doc);
    const b = box(setPartScale(200)(doc));
    expect(b.x1 - b.x0).toBe(2 * (a.x1 - a.x0));
  });

  it('the same size returns the same document', () => {
    const doc = circuitDoc();
    expect(setPartScale(100)(doc)).toBe(doc);
  });

  it('chips keep their size: the NE555 box stays as it was', () => {
    const doc = example('ne555-flasher');
    const big = setPartScale(125)(doc);
    const chip = doc.parts.find((p) => p.symbol === 'ic-ne555');
    if (!chip) throw new Error('no NE555');
    expect(partBounds(big, chip)).toEqual(partBounds(doc, chip));
  });

  it('a part slides along its leads so that its pin stops at the corner of its wire', () => {
    // GB1 «+» is 7.5 mm below the corner; at 200 % it would run 2.5 mm past it, and «−» has room.
    const doc = new Builder()
      .part('SA1', 'switch-spst', 10000, 3250)
      .part('GB1', 'battery-pack', 14000, 5000, 90)
      .wire('SA1.2', 'GB1.+', [14000, 3250])
      .wire('GB1.-', 'SA1.1', [14000, 9000], [8000, 9000], [8000, 3250]).doc;
    const big = setPartScale(200)(doc);
    expect(checkInvariants(big)).toEqual([]);
    const gb = byDesignator(big, 'GB1');
    expect(gb.y).toBeGreaterThan(byDesignator(doc, 'GB1').y);
    expect(pinPosition(big, gb, '+').y).toBe(3250);
  });

  it("a pin that lands on its node takes the node's place; back at 100 % the node returns", () => {
    // At 175 % HL2 reaches both rails and HL3 the top one: three pins land on nodes.
    const doc = parallelLamps();
    const big = setPartScale(175)(doc);
    const hl2 = byDesignator(big, 'HL2');
    expect(big.nodes).toHaveLength(doc.nodes.length - 3);
    const onPin = (pin: string) =>
      big.wires.filter((w) =>
        [w.a, w.b].some((e) => e.kind === 'pin' && e.part === hl2.id && e.pin === pin),
      ).length;
    expect([onPin('1'), onPin('2')]).toEqual([2, 2]);
    const back = setPartScale(100)(big);
    expect(checkInvariants(back)).toEqual([]);
    expect(netsOf(back)).toEqual(netsOf(doc));
  });

  it('a straight wire that left a pin sideways steps in its middle, not back over the lead', () => {
    // OUT of the NE555 runs straight to VD2 «K»; at 125 % that pin moves 2.5 mm down.
    const doc = example('ne555-flasher');
    const big = setPartScale(125)(doc);
    const vd2 = byDesignator(big, 'VD2');
    const out = big.wires.find(
      (w) => w.b.kind === 'pin' && w.b.part === vd2.id && w.b.pin === 'K' && w.a.kind === 'pin',
    );
    expect(out?.bends).toHaveLength(2);
  });

  it('refuses when a part has no room either way, naming the parts', () => {
    const doc = parallelLamps();
    const e = refusal(() => setPartScale(200)(doc));
    expect(e.code).toBe('parts-crowded');
    expect(e.detail).toBe('HL1, HL2, HL3');
  });

  it('size after size, in any order: refused, or valid with nothing sticking out', () => {
    const all = [100, 125, 150, 175, 200] as const;
    for (const [name, make] of cases)
      for (const a of all)
        for (const b of all) {
          let at: Doc;
          try {
            at = setPartScale(a)(make());
          } catch (e) {
            if (e instanceof CommandError && e.code === 'parts-crowded') continue;
            throw e;
          }
          let next: Doc;
          try {
            next = setPartScale(b)(at);
          } catch (e) {
            if (e instanceof CommandError && e.code === 'parts-crowded' && b > a) continue;
            throw e;
          }
          expect(checkInvariants(next), `${name} ${a}→${b}`).toEqual([]);
          expect(backOverLeads(next), `${name} ${a}→${b}`).toEqual([]);
        }
  });

  it('a rail through a pin does not bend round it: 175 % then 200 % is refused', () => {
    // At 175 % the lamps' pins sit on the rails; growing further would push them through.
    const at175 = setPartScale(175)(parallelLamps());
    const e = refusal(() => setPartScale(200)(at175));
    expect(e.code).toBe('parts-crowded');
  });

  it('refuses when two parts on a straight wire run into each other; a ground is named', () => {
    const e = refusal(() => setPartScale(200)(example('branches-and-node')));
    expect(e.code).toBe('parts-crowded');
    expect(e.detail).toBe('R1, VD1, Земля');
  });

  it('a pin-to-pin joint (ADR-022) parts into a wire and comes back as a joint', () => {
    // The ground pin put on GB1 "−": wire w4 becomes a joint (as in commands.test.ts).
    const joint = transformPart('gnd1', { x: 6000, y: 7500, rotation: 0, mirror: false })(
      circuitDoc(),
    );
    const w4 = (d: Doc) => d.wires.find((w) => w.id === 'w4')!;
    expect(isPinJoint(joint, w4(joint))).toBe(true);
    const big = setPartScale(150)(joint);
    expect(checkInvariants(big)).toEqual([]);
    expect(netsOf(big)).toEqual(netsOf(joint));
    const back = setPartScale(100)(big);
    expect(checkInvariants(back)).toEqual([]);
    expect(netsOf(back)).toEqual(netsOf(joint));
    expect(isPinJoint(back, w4(back))).toBe(true);
  });
});

describe('clipboard across part sizes (ADR-031)', () => {
  it('a group copied at 100 % pastes at 200 % with its wires on the pins', () => {
    const doc = circuitDoc();
    const clip = copySelection(doc, [
      { kind: 'part', id: 'sa1' },
      { kind: 'part', id: 'hl1' },
      { kind: 'wire', id: 'w2' },
    ]);
    expect(clip.partScale).toBe(100);
    const big = setPartScale(200)(doc);
    let n = 0;
    const out = paste(clip, { x: 0, y: 5000 }, () => `x${n++}`)(big);
    expect(checkInvariants(out)).toEqual([]);
    endsOnPins(out);
  });

  it('clipAtScale keeps a clip at its own size untouched', () => {
    const clip = copySelection(circuitDoc(), [{ kind: 'part', id: 'hl1' }]);
    expect(clipAtScale(clip, 100)).toBe(clip);
    const big = clipAtScale(clip, 150);
    expect(big.partScale).toBe(150);
    // pasteClip itself takes the clip as it is.
    const r = pasteClip(setPartScale(150)(circuitDoc()), big, { x: 0, y: 5000 }, () => 'p');
    expect(checkInvariants(r.doc)).toEqual([]);
  });
});

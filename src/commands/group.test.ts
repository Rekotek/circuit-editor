import { describe, expect, it } from 'vitest';
import { getSymbol } from '../catalog/index.ts';
import { bomLines } from '../model/bom.ts';
import { copySelection, pasteClip } from '../model/clipboard.ts';
import { netFinder, netsOf, pinKey } from '../model/connectivity.ts';
import { freeEnds, touches } from '../model/warnings.ts';
import { newDocument, PLAIN_TEXT, type Doc } from '../model/document.ts';
import { isOrthogonalPath, wirePoints } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import type { Selection } from '../model/selection.ts';
import { CIRCUIT_NETS, circuitDoc, circuitWithNode } from '../test-support/fixtures.ts';
import { addPart, addWire, CommandError, deletePart, setDesignator, setValue } from './commands.ts';
import { deleteSelection, moveSelection, paste } from './group.ts';
import { setFontSizes, setLabelOffset, setTitle, updateText, addText } from './sheet.ts';
import { connectWire, placeJunction } from './wires.ts';

const at = (x: number, y: number) => ({ x, y, rotation: 0 as const, mirror: false });
function ids(prefix = 'n'): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}
const ok = (doc: Doc): Doc => {
  expect(checkInvariants(doc)).toEqual([]);
  for (const w of doc.wires) expect(isOrthogonalPath(wirePoints(doc, w))).toBe(true);
  return doc;
};
const parts = (...p: string[]): Selection => p.map((id) => ({ kind: 'part', id }));
const wires = (...w: string[]): Selection => w.map((id) => ({ kind: 'wire', id }));

describe('designators (ACCEPTANCE: «Обозначения»)', () => {
  it('a new part gets the smallest free number; a duplicate typed by hand is rejected', () => {
    const r = getSymbol('resistor');
    let doc = newDocument();
    for (const id of ['a', 'b', 'c', 'd']) doc = addPart(r, at(1000, 1000), id)(doc);
    expect(doc.parts.map((p) => p.designator)).toEqual(['R1', 'R2', 'R3', 'R4']);
    doc = deleteSelection(parts('c'))(doc);
    // Deleting does not renumber the others; the gap is filled first (ADR-012).
    expect(doc.parts.map((p) => p.designator)).toEqual(['R1', 'R2', 'R4']);
    doc = addPart(r, at(1000, 1000), 'e')(doc);
    expect(doc.parts.at(-1)!.designator).toBe('R3');
    expect(() => setDesignator('e', 'R1')(doc)).toThrow(CommandError);
    expect(setDesignator('e', 'R9')(doc).parts.at(-1)!.designator).toBe('R9');
  });
});

describe('group move', () => {
  it('moving the whole circuit keeps nets and translates wires', () => {
    const doc = circuitDoc();
    const sel = [...parts('gb1', 'sa1', 'hl1', 'gnd1'), ...wires('w1', 'w2', 'w3', 'w4')];
    const moved = ok(moveSelection(sel, 500, -250)(doc));
    expect(netsOf(moved)).toEqual(CIRCUIT_NETS);
    expect(wirePoints(moved, moved.wires[0]!)).toEqual(
      wirePoints(doc, doc.wires[0]!).map((p) => ({ x: p.x + 500, y: p.y - 250 })),
    );
  });

  it('moving two parts re-routes the wires to the part left behind', () => {
    const doc = circuitDoc();
    const moved = ok(moveSelection(parts('sa1', 'hl1'), 1000, 750)(doc));
    expect(netsOf(moved)).toEqual(CIRCUIT_NETS);
  });

  it('a zero offset returns the same document object', () => {
    const doc = circuitDoc();
    expect(moveSelection(parts('sa1'), 0, 0)(doc)).toBe(doc);
  });

  it('a node moves with the group only when all its wires are selected', () => {
    const doc = circuitWithNode();
    const all = ok(moveSelection(wires('w3a', 'w3b', 'w5'), 0, 500)(doc));
    expect(all.nodes[0]!.at).toEqual({ x: 11000, y: 11500 });
    const some = ok(moveSelection(wires('w5'), 0, 500)(doc));
    expect(some.nodes[0]!.at).toEqual({ x: 11000, y: 11000 });
    expect(
      wirePoints(
        some,
        some.wires.find((w) => w.id === 'w5')!,
      ).at(-1),
    ).toEqual({
      x: 11000,
      y: 13500,
    });
    // A sideways move would lay the branch along the rail: the node slides instead (SPEC §2.4, step 5).
    const side = ok(moveSelection(wires('w5'), 250, 0)(doc));
    expect(side.nodes[0]!.at).toEqual({ x: 11250, y: 11000 });
    expect(
      wirePoints(
        side,
        side.wires.find((w) => w.id === 'w5')!,
      ),
    ).toEqual([
      { x: 11250, y: 11000 },
      { x: 11250, y: 13000 },
    ]);
  });
});

describe('copy and paste (ACCEPTANCE: «Копирование»)', () => {
  it('a copied group keeps its inner links, cuts the outer ones and gets new designators', () => {
    const doc = circuitDoc();
    const sel = [...parts('sa1', 'hl1'), ...wires('w1', 'w2')];
    const clip = copySelection(doc, sel);
    const r = pasteClip(doc, clip, { x: 500, y: 500 }, ids());
    const next = ok(r.doc);
    const copies = next.parts.slice(doc.parts.length);
    expect(copies.map((p) => p.designator)).toEqual(['SA2', 'HL2']);
    expect(copies.map((p) => [p.x, p.y])).toEqual([
      [10500, 5500],
      [15500, 8000],
    ]);
    const [sa2, hl2] = copies.map((p) => p.id);
    // w2 (switch → lamp) is inside the group: its copy joins the copies.
    expect(netsOf(next)).toContainEqual([`${hl2}:1`, `${sa2}:2`].sort());
    // w1 went to the battery, which was not copied: the copy ends free, the battery nets are untouched.
    expect(netsOf(next)).toContainEqual([`${sa2}:1`]);
    expect(netsOf(next)).toContainEqual(['gb1:+', 'sa1:1']);
    const freeEnd = next.wires.at(-2)!.a;
    expect(freeEnd).toEqual({ kind: 'free', at: { x: 4500, y: 8000 } });
    expect(r.selection).toHaveLength(4);
  });

  it('renumbering fills gaps and counts parts pasted in the same step', () => {
    const r = getSymbol('resistor');
    let doc = newDocument();
    for (const id of ['a', 'b', 'c']) doc = addPart(r, at(1000, 1000), id)(doc);
    doc = deleteSelection(parts('b'))(doc); // R1, R3
    const clip = copySelection(doc, parts('a', 'c'));
    const next = ok(paste(clip, { x: 500, y: 500 }, ids())(doc));
    expect(next.parts.map((p) => p.designator)).toEqual(['R1', 'R3', 'R2', 'R4']);
    // Pasting into a document where the designators are free keeps them.
    const empty = ok(paste(clip, { x: 0, y: 0 }, ids())(newDocument()));
    expect(empty.parts.map((p) => p.designator)).toEqual(['R1', 'R3']);
    expect(Object.keys(empty.symbols)).toEqual(['resistor']);
  });

  it('a copied T-branch keeps its node; a node left with two wires is merged', () => {
    const doc = circuitWithNode();
    const three = copySelection(doc, wires('w3a', 'w3b', 'w5'));
    expect(three.nodes).toHaveLength(1);
    expect(three.wires).toHaveLength(3);
    const two = copySelection(doc, wires('w3a', 'w5'));
    expect(two.nodes).toHaveLength(0);
    expect(two.wires).toHaveLength(1);
    ok(pasteClip(doc, two, { x: 250, y: 250 }, ids('z')).doc);
  });
});

describe('delete selection', () => {
  it('deleting a part and a branch leaves no dangling links', () => {
    const doc = ok(deleteSelection([...parts('hl1'), ...wires('w5')])(circuitWithNode()));
    expect(doc.nodes).toHaveLength(0);
    expect(doc.parts.map((p) => p.id)).not.toContain('hl1');
  });
});

describe('parts list and values (ACCEPTANCE: «Номиналы»)', () => {
  it('lists designators sorted by prefix and number, without labels and ground', () => {
    let doc = circuitDoc();
    const n = ids();
    for (let i = 0; i < 10; i++) doc = addPart(getSymbol('resistor'), at(1000, 1000), n())(doc);
    doc = addPart(getSymbol('power-label'), at(2000, 2000), 'pl')(doc);
    const names = bomLines(doc).map((l) => l.name);
    expect(names).toEqual([
      'GB1',
      'HL1',
      'R1',
      'R2',
      'R3',
      'R4',
      'R5',
      'R6',
      'R7',
      'R8',
      'R9',
      'R10',
      'SA1',
    ]);
  });

  it('a value edited through the list row is the same change as in the part properties', () => {
    const doc = circuitDoc();
    const row = bomLines(doc).find((l) => l.name === 'GB1')!;
    const next = setValue(row.part!, '9 В')(doc);
    expect(next.parts.find((p) => p.id === 'gb1')!.value).toBe('9 В');
    expect(bomLines(next).find((l) => l.name === 'GB1')!.value).toBe('9 В');
  });
});

describe('sheet commands', () => {
  it('rejects an empty title, a font size out of range and a text block that is too small', () => {
    const doc = newDocument();
    expect(() => setTitle('   ')(doc)).toThrow(CommandError);
    expect(setTitle(' Мигалка ')(doc).title).toBe('Мигалка');
    expect(() => setFontSizes({ labelSize: 100 })(doc)).toThrow(CommandError);
    expect(setFontSizes({ labelSize: 500 })(doc).text).toEqual({ labelSize: 500, textSize: 350 });
    const t = addText({ id: 't', x: 1000, y: 1000, w: 4000, h: 2000, text: '', ...PLAIN_TEXT })(
      doc,
    );
    expect(() => updateText('t', { w: 10 })(t)).toThrow(CommandError);
    expect(() => setLabelOffset('nope', 'value', { x: 0, y: 0 })(doc)).toThrow(CommandError);
  });

  it('a T-branch drawn from a part pin survives a group move of the part', () => {
    let doc = circuitDoc();
    doc = connectWire(
      {
        id: 't',
        a: { kind: 'pin', part: 'sa1', pin: '1' },
        b: { kind: 'wire', wire: 'w3', at: { x: 9250, y: 11000 } },
        bends: [],
      },
      ids('j'),
    )(doc);
    const nets = netsOf(doc);
    const moved = ok(moveSelection(parts('sa1'), 250, 250)(doc));
    expect(netsOf(moved)).toEqual(nets);
  });
});

describe('deleting a part keeps the wires that met on its pin connected (owner, 2026-12-18)', () => {
  const r = getSymbol('resistor');
  const pin = (part: string, p: string) => ({ kind: 'pin' as const, part, pin: p });
  /** r1:2 → x:2 and x:2 → r3:1 meet on x:2 at (15000, 12000); r4:1 lies on x:2 too. */
  function bus(): Doc {
    let doc = newDocument();
    doc = addPart(r, at(10000, 10000), 'r1')(doc);
    doc = addPart(r, at(14000, 12000), 'x')(doc);
    doc = addPart(r, at(18000, 14000), 'r3')(doc);
    doc = addWire({
      id: 'w1',
      a: pin('r1', '2'),
      b: pin('x', '2'),
      bends: [{ x: 15000, y: 10000 }],
    })(doc);
    doc = addWire({
      id: 'w2',
      a: pin('x', '2'),
      b: pin('r3', '1'),
      bends: [{ x: 15000, y: 14000 }],
    })(doc);
    return ok(doc);
  }
  const same = (doc: Doc, a: string, b: string): boolean => {
    const net = netFinder(doc);
    return net(a) === net(b);
  };

  it('two wires on a deleted pin become one wire, with no free end and no touch', () => {
    const doc = ok(deleteSelection(parts('x'))(bus()));
    expect(same(doc, pinKey('r1', '2'), pinKey('r3', '1'))).toBe(true);
    expect(freeEnds(doc)).toEqual([]);
    expect(touches(doc)).toEqual([]);
    expect(doc.wires).toHaveLength(1);
    expect(doc.nodes).toEqual([]);
    expect(same(ok(deletePart('x')(bus())), pinKey('r1', '2'), pinKey('r3', '1'))).toBe(true);
  });

  it('three wires on a deleted pin meet at a node', () => {
    let doc = bus();
    doc = addPart(r, at(18000, 12000), 'r5')(doc);
    doc = addWire({ id: 'w3', a: pin('r5', '1'), b: pin('x', '2'), bends: [] })(doc);
    doc = ok(deleteSelection(parts('x'))(doc));
    expect(doc.nodes).toHaveLength(1);
    expect(doc.nodes[0]!.at).toEqual({ x: 15000, y: 12000 });
    expect(same(doc, pinKey('r5', '1'), pinKey('r3', '1'))).toBe(true);
    expect(freeEnds(doc)).toEqual([]);
  });

  it('a pin joined pin-to-pin (ADR-022) takes over the wires of the deleted pin', () => {
    let doc = addPart(r, at(16000, 12000), 'r4')(bus());
    // A joint has zero length, so `ok` (orthogonal paths) does not apply to this step.
    doc = placeJunction({ x: 15000, y: 12000 }, ids('j'))(doc);
    expect(checkInvariants(doc)).toEqual([]);
    doc = ok(deleteSelection(parts('x'))(doc));
    expect(same(doc, pinKey('r1', '2'), pinKey('r4', '1'))).toBe(true);
    expect(same(doc, pinKey('r3', '1'), pinKey('r4', '1'))).toBe(true);
    expect(freeEnds(doc)).toEqual([]);
    expect(touches(doc)).toEqual([]);
  });

  it('two pins joined only through the deleted pin stay joined pin-to-pin', () => {
    let doc = addPart(r, at(14000, 12000), 'x')(newDocument());
    doc = addPart(r, at(16000, 12000), 'r4')(doc);
    doc = addPart(r, { x: 15000, y: 11000, rotation: 90, mirror: false }, 'v')(doc); // v:2 on x:2
    doc = placeJunction({ x: 15000, y: 12000 }, ids('j'))(doc);
    expect(doc.wires).toHaveLength(2);
    doc = deleteSelection(parts('x'))(doc);
    expect(checkInvariants(doc)).toEqual([]);
    expect(same(doc, pinKey('r4', '1'), pinKey('v', '2'))).toBe(true);
    expect(doc.wires).toHaveLength(1);
    expect(touches(doc)).toEqual([]);
  });

  it('pins of deleted parts joined pin-to-pin count as one pin', () => {
    let doc = addPart(r, at(16000, 12000), 'r4')(bus());
    doc = placeJunction({ x: 15000, y: 12000 }, ids('j'))(doc);
    doc = ok(deleteSelection(parts('x', 'r4'))(doc));
    expect(same(doc, pinKey('r1', '2'), pinKey('r3', '1'))).toBe(true);
    expect(doc.wires).toHaveLength(1);
    expect(freeEnds(doc)).toEqual([]);
  });

  it('one wire on a deleted pin still gets a free end', () => {
    let doc = addPart(r, at(14000, 12000), 'x')(addPart(r, at(10000, 10000), 'r1')(newDocument()));
    doc = addWire({
      id: 'w1',
      a: pin('r1', '2'),
      b: pin('x', '2'),
      bends: [{ x: 15000, y: 10000 }],
    })(doc);
    doc = ok(deleteSelection(parts('x'))(doc));
    expect(freeEnds(doc)).toEqual([{ x: 15000, y: 12000 }]);
  });
});

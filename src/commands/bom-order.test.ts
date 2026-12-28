// Order of the parts list rows (ADR-034): sorted by default, dragged rows keep their place.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { elementsLike, getSymbol } from '../catalog/index.ts';
import { addPart, deletePart, type Command } from './commands.ts';
import { addBomRow, deleteBomRow, moveBomLine, sortBom } from './sheet.ts';
import { bomLines } from '../model/bom.ts';
import { newDocument, parseDocument, type Doc } from '../model/document.ts';
import { checkInvariants } from '../model/invariants.ts';

const at = (x: number) => ({ x, y: 5000, rotation: 0, mirror: false }) as const;
const run = (doc: Doc, ...cmds: Command[]): Doc => cmds.reduce((d, c) => c(d), doc);
const resistor = (id: string, x = 5000): Command => addPart(getSymbol('resistor'), at(x), id);
const chip = (id: string, x = 5000): Command => {
  const sym = getSymbol('ic-cd4013-1');
  return addPart(sym, at(x), id, elementsLike(sym));
};
const row = (id: string, name = id): Command => addBomRow({ id, name, value: '' });
const names = (d: Doc) => bomLines(d).map((l) => l.name);
const keyOf = (d: Doc, name: string) => bomLines(d).find((l) => l.name === name)?.key ?? '';
/** Drag the row named `name` to position `to`. */
const drag =
  (name: string, to: number): Command =>
  (d) =>
    moveBomLine(keyOf(d, name), to)(d);

/** R1, R2, R3 and a note. */
const base = () =>
  run(newDocument(), resistor('a'), resistor('b'), resistor('c'), row('m', 'Провода'));

describe('parts list order (ADR-034)', () => {
  it('an empty order is the sort: parts by prefix and number, then the manual rows', () => {
    const d = run(base(), addPart(getSymbol('cap'), at(9000), 'k'));
    expect(d.bom.order).toEqual([]);
    expect(names(d)).toEqual(['C1', 'R1', 'R2', 'R3', 'Провода']);
  });

  it('a dragged row keeps its place; a manual row can stand between parts', () => {
    const d = run(base(), drag('R3', 0), drag('Провода', 1));
    expect(names(d)).toEqual(['R3', 'Провода', 'R1', 'R2']);
    expect(checkInvariants(d)).toEqual([]);
  });

  it('a new part goes before the next part in the sort: a note under R1 stays there', () => {
    let d = run(newDocument(), resistor('a'), resistor('c'), row('m', 'под R1'));
    d = run(d, drag('под R1', 1)); // R1, под R1, R2
    d = run(d, resistor('b')); // R3
    expect(names(d)).toEqual(['R1', 'под R1', 'R2', 'R3']);
  });

  it('a new part without a following part goes right after the last part; with no parts, first', () => {
    let d = run(base(), drag('R1', 2)); // R2, R3, R1, Провода
    d = run(d, resistor('d'));
    expect(names(d)).toEqual(['R2', 'R3', 'R1', 'R4', 'Провода']);
    let e = run(newDocument(), row('m', 'n1'), row('n', 'n2'), drag('n2', 0));
    e = run(e, resistor('a'));
    expect(names(e)).toEqual(['R1', 'n2', 'n1']);
  });

  it('a new manual row goes last', () => {
    const d = run(base(), drag('Провода', 0), row('z', 'Ещё'));
    expect(names(d)).toEqual(['Провода', 'R1', 'R2', 'R3', 'Ещё']);
  });

  it('a deleted row that comes back by undo returns to its place', () => {
    const d = run(base(), drag('R2', 0));
    const without = run(d, deletePart('b'), deleteBomRow('m'));
    expect(names(without)).toEqual(['R1', 'R3']);
    // Undo restores the earlier document; the stale keys meanwhile broke nothing.
    expect(checkInvariants(without)).toEqual([]);
    expect(names(d)).toEqual(['R2', 'R1', 'R3', 'Провода']);
  });

  it('a renamed part keeps its place', () => {
    const d = run(base(), drag('R1', 2), (doc) => ({
      ...doc,
      parts: doc.parts.map((p) => (p.id === 'a' ? { ...p, designator: 'R9' } : p)),
    }));
    expect(names(d)).toEqual(['R2', 'R3', 'R9', 'Провода']);
  });

  it('a chip package keeps its place when its first element is deleted', () => {
    let d = run(newDocument(), resistor('a'), chip('u1'), chip('u2', 9000)); // DD1.1, DD1.2
    expect(names(d)).toEqual(['DD1', 'R1']);
    d = run(d, drag('DD1', 1));
    expect(names(d)).toEqual(['R1', 'DD1']);
    d = run(d, deletePart('u1'));
    expect(names(d)).toEqual(['R1', 'DD1']);
  });

  it('"sort again" returns to the default order', () => {
    const d = run(base(), drag('Провода', 0), drag('R3', 1), sortBom());
    expect(d.bom.order).toEqual([]);
    expect(names(d)).toEqual(['R1', 'R2', 'R3', 'Провода']);
  });

  it('a drop on the same place changes nothing; a bad position is refused', () => {
    const d = base();
    expect(drag('R2', 1)(d)).toBe(d);
    expect(() => drag('R2', 4)(d)).toThrow();
    expect(() => moveBomLine('p:nope', 0)(d)).toThrow();
  });

  it('any order: the rows are the same set, adding a part moves no other row', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.nat(5), fc.nat(5)), { maxLength: 8 }), (moves) => {
        let d = run(base(), row('n', 'Ещё'), resistor('d'));
        for (const [from, to] of moves) {
          const lines = bomLines(d);
          d = moveBomLine(lines[from % lines.length]!.key, to % lines.length)(d);
        }
        const before = bomLines(d).map((l) => l.key);
        expect([...before].sort()).toEqual(
          bomLines(run(base(), row('n', 'Ещё'), resistor('d')))
            .map((l) => l.key)
            .sort(),
        );
        const after = bomLines(run(d, resistor('e'))).map((l) => l.key);
        expect(after.filter((k) => k !== 'p:e')).toEqual(before);
      }),
    );
  });

  it('a schema 4 document migrates to the sorted order', () => {
    const doc = run(base(), drag('R3', 0));
    const bom: Record<string, unknown> = { ...doc.bom };
    delete bom.order;
    const migrated = parseDocument({ ...doc, schema: 4, bom });
    expect(migrated.bom.order).toEqual([]);
    expect(names(migrated)).toEqual(['R1', 'R2', 'R3', 'Провода']);
  });
});

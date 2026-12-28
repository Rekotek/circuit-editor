// Renumbering in GOST order (ADR-037): columns left to right, each top to bottom.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { elementsLike, getSymbol } from '../catalog/index.ts';
import { splitDesignator } from '../model/designators.ts';
import { newDocument, type Doc } from '../model/document.ts';
import { checkInvariants } from '../model/invariants.ts';
import { History } from './history.ts';
import { addPart, setDesignator, type Command } from './commands.ts';
import { moveBomLine } from './sheet.ts';
import { bomLines } from '../model/bom.ts';
import { renumberParts } from './renumber.ts';

const at = (x: number, y: number) => ({ x, y, rotation: 0, mirror: false }) as const;
const run = (doc: Doc, ...cmds: Command[]): Doc => cmds.reduce((d, c) => c(d), doc);
const part =
  (symbol: string, id: string, x: number, y: number): Command =>
  (d) =>
    addPart(getSymbol(symbol), at(x, y), id)(d);
const element = (symbol: string, id: string, x: number, y: number): Command => {
  const sym = getSymbol(symbol);
  return addPart(sym, at(x, y), id, elementsLike(sym));
};
const names = (d: Doc): Record<string, string | null> =>
  Object.fromEntries(d.parts.map((p) => [p.id, p.designator]));

describe('renumberParts (ADR-037)', () => {
  it('numbers by columns: the left column top to bottom, then the next one', () => {
    // Placed in a scrambled order: R1 bottom right … R6 top left.
    const d = run(
      newDocument(),
      part('resistor', 'br', 30000, 20000),
      part('resistor', 'tr', 30000, 5000),
      part('resistor', 'bm', 20000, 20000),
      part('resistor', 'tm', 20000, 5000),
      part('resistor', 'bl', 10000, 20000),
      part('resistor', 'tl', 10000, 5000),
      renumberParts(),
    );
    expect(names(d)).toEqual({
      tl: 'R1',
      bl: 'R2',
      tm: 'R3',
      bm: 'R4',
      tr: 'R5',
      br: 'R6',
    });
    expect(checkInvariants(d)).toEqual([]);
  });

  it('a part a little off the column line stays in the column', () => {
    const d = run(
      newDocument(),
      part('resistor', 'low', 10400, 20000),
      part('resistor', 'next', 20000, 1000),
      part('resistor', 'top', 10000, 5000),
      renumberParts(),
    );
    expect(names(d)).toEqual({ top: 'R1', low: 'R2', next: 'R3' });
  });

  it('numbers every letter prefix from 1', () => {
    const d = run(
      newDocument(),
      part('cap', 'c-right', 20000, 5000),
      part('resistor', 'r-right', 20000, 10000),
      part('cap', 'c-left', 10000, 5000),
      part('resistor', 'r-left', 10000, 10000),
      renumberParts(),
    );
    expect(names(d)).toEqual({
      'c-right': 'C2',
      'r-right': 'R2',
      'c-left': 'C1',
      'r-left': 'R1',
    });
  });

  it('a chip package takes the number of its first element; element numbers stay', () => {
    const d0 = run(
      newDocument(),
      element('ic-cd4013-1', 'x', 30000, 5000),
      element('ic-cd4013-1', 'y', 20000, 5000),
      element('ic-cd4013-1', 'z', 10000, 20000),
    );
    expect(names(d0)).toEqual({ x: 'DD1.1', y: 'DD1.2', z: 'DD2.1' });
    const d = renumberParts()(d0);
    // z is the first in the walk: its package DD2 becomes DD1.
    expect(names(d)).toEqual({ x: 'DD2.1', y: 'DD2.2', z: 'DD1.1' });
    expect(checkInvariants(d)).toEqual([]);
  });

  it('swaps numbers in one step: R3 → R1 and R1 → R3', () => {
    const d0 = run(
      newDocument(),
      part('resistor', 'right', 20000, 5000),
      part('resistor', 'left', 10000, 5000),
    );
    expect(names(d0)).toEqual({ right: 'R1', left: 'R2' });
    const h = new History(d0);
    h.run(renumberParts());
    expect(names(h.doc)).toEqual({ right: 'R2', left: 'R1' });
    expect(h.run(renumberParts())).toBe(h.doc);
    h.undo();
    expect(names(h.doc)).toEqual({ right: 'R1', left: 'R2' });
    expect(h.canUndo).toBe(false);
  });

  it('a designator edited into another shape is kept and its number stays taken', () => {
    const d = run(
      newDocument(),
      part('resistor', 'odd', 30000, 5000),
      setDesignator('odd', 'R2.1'),
      part('resistor', 'x', 40000, 5000),
      setDesignator('x', 'R7a'),
      part('resistor', 'b', 20000, 5000),
      part('resistor', 'a', 10000, 5000),
      renumberParts(),
    );
    expect(names(d)).toEqual({ a: 'R1', b: 'R3', odd: 'R2.1', x: 'R7a' });
    expect(checkInvariants(d)).toEqual([]);
  });

  it('rows of the parts list ordered by hand stay with their parts', () => {
    const d0 = run(
      newDocument(),
      part('resistor', 'right', 20000, 5000),
      part('resistor', 'left', 10000, 5000),
      (d) => moveBomLine(bomLines(d)[1]?.key ?? '', 0)(d),
    );
    expect(bomLines(d0).map((l) => l.name)).toEqual(['R2', 'R1']);
    const d = renumberParts()(d0);
    expect(bomLines(d).map((l) => [l.part, l.name])).toEqual([
      ['left', 'R1'],
      ['right', 'R2'],
    ]);
  });

  it('property: valid documents stay valid, packages and elements stay, a second run changes nothing', () => {
    const kinds = ['resistor', 'cap', 'ic-cd4013-1', 'ic-cd4013-2'] as const;
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            kind: fc.constantFrom(...kinds),
            x: fc.integer({ min: 20, max: 180 }),
            y: fc.integer({ min: 20, max: 120 }),
          }),
          { maxLength: 12 },
        ),
        (items) => {
          const d0 = run(
            newDocument(),
            ...items.map(({ kind, x, y }, i) =>
              kind.startsWith('ic-')
                ? element(kind, `p${i}`, x * 100, y * 100)
                : part(kind, `p${i}`, x * 100, y * 100),
            ),
          );
          const d = renumberParts()(d0);
          expect(checkInvariants(d)).toEqual([]);
          expect(renumberParts()(d)).toBe(d);
          // Same packages (as sets of parts), same element numbers.
          const groups = (doc: Doc): string[] => {
            const byPkg = new Map<string, string[]>();
            for (const p of doc.parts) {
              if (p.designator === null) continue;
              const pkg = splitDesignator(p.designator).pkg;
              byPkg.set(pkg, [...(byPkg.get(pkg) ?? []), p.id]);
            }
            return [...byPkg.values()].map((ids) => ids.sort().join()).sort();
          };
          expect(groups(d)).toEqual(groups(d0));
          for (const p of d.parts) {
            const before = d0.parts.find((q) => q.id === p.id);
            expect(splitDesignator(p.designator ?? '').n).toBe(
              splitDesignator(before?.designator ?? '').n,
            );
          }
        },
      ),
    );
  });
});

// A palette row that places elements together (ADR-041): NE556, one half a generator, the other
// a one-shot, in a new package.
import { describe, expect, it } from 'vitest';
import { elementsLike, getSymbol, NE556_PAIR } from '../catalog/index.ts';
import { setPlacements } from './element-set.ts';
import { EditorStore } from './store.ts';
import { newDocument, type Doc } from '../model/document.ts';
import { findPart, pinPosition } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { applyLinear, placement, type QuarterTurn } from '../units/index.ts';
import { addPackage, addPart, type Command } from '../commands/commands.ts';

const run = (doc: Doc, ...cmds: Command[]): Doc => cmds.reduce((d, c) => c(d), doc);
const at = (x: number) => ({ x, y: 5000, rotation: 0, mirror: false }) as const;
const place = (id: string, part: string, x = 5000): Command => {
  const sym = getSymbol(id);
  return addPart(sym, at(x), part, elementsLike(sym));
};
const pair = (x: number, ids: readonly [string, string]): Command =>
  addPackage(
    setPlacements(NE556_PAIR, { x, y: 10000 }, 0, false).map((e, i) => ({ ...e, id: ids[i]! })),
  );
const row = (d: Doc, id: string) => {
  const p = findPart(d, id);
  return [p.designator, p.symbol, p.value];
};

describe('NE556 as a pair: a generator and a one-shot (ADR-041)', () => {
  it('opens a new package: DA1.1 the generator, DA1.2 the one-shot', () => {
    const d = run(newDocument(), pair(5000, ['a', 'b']));
    expect([row(d, 'a'), row(d, 'b')]).toEqual([
      ['DA1.1', 'ic-ne556-1', 'NE556'],
      ['DA1.2', 'ic-ne556-mono-2', 'NE556'],
    ]);
    expect(findPart(d, 'b').x - findPart(d, 'a').x).toBe(7500);
    expect(checkInvariants(d)).toEqual([]);
  });

  it('never fills a half-empty package: a lone half and NE555 keep their numbers', () => {
    const d = run(
      newDocument(),
      place('ic-ne555', 'timer'),
      place('ic-ne556-1', 'half', 10000),
      pair(5000, ['a', 'b']),
    );
    expect([findPart(d, 'timer').designator, findPart(d, 'half').designator]).toEqual([
      'DA1',
      'DA2.1',
    ]);
    expect([row(d, 'a')[0], row(d, 'b')[0]]).toEqual(['DA3.1', 'DA3.2']);
    expect(checkInvariants(d)).toEqual([]);
  });

  it("keeps the document's snapshot of a half drawn with an older version", () => {
    const old = { ...getSymbol('ic-ne556-1'), version: 4 };
    const doc = { ...newDocument(), symbols: { [old.id]: old } };
    const d = run(doc, pair(5000, ['a', 'b']));
    expect(d.symbols['ic-ne556-1']?.version).toBe(4);
    expect(d.symbols['ic-ne556-mono-2']).toBeDefined();
  });

  it('refuses elements of different chips or the same element twice', () => {
    const half = getSymbol('ic-ne556-1');
    const p = { x: 0, y: 0, rotation: 0, mirror: false } as const;
    expect(() =>
      addPackage([
        { sym: half, at: p, id: 'a' },
        { sym: half, at: p, id: 'b' },
      ])(newDocument()),
    ).toThrow();
    expect(() =>
      addPackage([
        { sym: half, at: p, id: 'a' },
        { sym: getSymbol('ic-cd4013-2'), at: p, id: 'b' },
      ])(newDocument()),
    ).toThrow();
  });

  it('turns and mirrors as one part: the pins keep their places relative to each other', () => {
    const gap = (rotation: QuarterTurn, mirror: boolean) => {
      const placed = setPlacements(NE556_PAIR, { x: 20000, y: 20000 }, rotation, mirror);
      expect(placed.every((e) => !Object.is(e.at.x, -0) && !Object.is(e.at.y, -0))).toBe(true);
      const d = addPackage(placed.map((e, i) => ({ ...e, id: `p${i}` })))(newDocument());
      // From OUT of the generator to DIS of the one-shot.
      const out = pinPosition(d, findPart(d, 'p0'), 'out');
      const dis = pinPosition(d, findPart(d, 'p1'), 'dis');
      return { x: dis.x - out.x, y: dis.y - out.y };
    };
    const straight = gap(0, false);
    const turns: QuarterTurn[] = [0, 90, 180, 270];
    for (const mirror of [false, true])
      for (const rotation of turns) {
        const m = placement({ x: 0, y: 0, rotation, mirror });
        const want = applyLinear(m, straight);
        expect(gap(rotation, mirror)).toEqual({ x: want.x + 0, y: want.y + 0 });
      }
  });

  it('the editor places the pair in one step; one undo takes both away', () => {
    let n = 0;
    const store = new EditorStore(newDocument(), { newId: () => `s${++n}`, checkInvariants: true });
    const R = { pin: 100, wire: 80, part: 100, text: 0 };
    store.setTool({
      kind: 'place',
      symbol: 'ic-ne556-1',
      set: NE556_PAIR.id,
      rotation: 0,
      mirror: false,
    });
    store.pointerDown({ x: 5000, y: 10000 }, R);
    store.pointerUp();
    expect(store.getState().doc.parts.map((p) => p.designator)).toEqual(['DA1.1', 'DA1.2']);
    store.undo();
    expect(store.getState().doc.parts).toEqual([]);
  });

  it('a finger places the pair, selects both halves and goes back to «Выбор» (ADR-032)', () => {
    let n = 0;
    const store = new EditorStore(newDocument(), { newId: () => `f${++n}`, checkInvariants: true });
    const R = { pin: 100, wire: 80, part: 100, text: 0 };
    store.setTool({
      kind: 'place',
      symbol: 'ic-ne556-1',
      set: NE556_PAIR.id,
      rotation: 0,
      mirror: false,
    });
    store.pointerDown({ x: 5000, y: 10000 }, R, { once: true });
    store.pointerUp();
    const st = store.getState();
    expect(st.selection).toEqual(st.doc.parts.map((p) => ({ kind: 'part', id: p.id })));
    expect(st.selection).toHaveLength(2);
    expect(st.tool).toEqual({ kind: 'select' });
  });
});

// Elements of multi-element ICs (ADR-018): DD1.1, DD1.2 share one package.
import { describe, expect, it } from 'vitest';
import { elementsLike, getSymbol } from '../catalog/index.ts';
import { bomLines } from '../model/bom.ts';
import { copySelection, pasteClip } from '../model/clipboard.ts';
import { newDocument, type Doc } from '../model/document.ts';
import { findPart, pinPosition } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { parseSymbol } from '../model/symbol.ts';
import legacyCd4013 from '../catalog/symbols/ic-cd4013.json' with { type: 'json' };
import { addPart, addWire, setDesignator, setValue, type Command } from './commands.ts';

const at = (x: number) => ({ x, y: 5000, rotation: 0, mirror: false }) as const;
const run = (doc: Doc, ...cmds: Command[]): Doc => cmds.reduce((d, c) => c(d), doc);
const valid = (d: Doc) => expect(checkInvariants(d)).toEqual([]);

/** Place a palette entry the way the editor does: with the elements of its kind. */
const place = (id: string, part: string, x = 5000): Command => {
  const sym = getSymbol(id);
  return addPart(sym, at(x), part, elementsLike(sym));
};
const des = (d: Doc, id: string) => findPart(d, id).designator;
const symOf = (d: Doc, id: string) => findPart(d, id).symbol;

describe('elements of a chip (ADR-018)', () => {
  it('mixes the timer modes in one NE556 package (the author, 2026-11-26)', () => {
    const d = run(
      newDocument(),
      place('ic-ne556-1', 'a'),
      place('ic-ne556-mono-1', 'b', 10000),
      place('ic-ne556-bistable-1', 'c', 15000),
    );
    expect([des(d, 'a'), des(d, 'b'), des(d, 'c')]).toEqual(['DA1.1', 'DA1.2', 'DA2.1']);
    expect([symOf(d, 'b'), symOf(d, 'c')]).toEqual(['ic-ne556-mono-2', 'ic-ne556-bistable-1']);
    expect(bomLines(d).map((l) => [l.name, l.value])).toEqual([
      ['DA1', 'NE556'],
      ['DA2', 'NE556'],
    ]);
    valid(d);
  });

  it('fills a package before opening the next one; the supply is on the first element', () => {
    const d = run(
      newDocument(),
      place('ic-cd4013-1', 'a'),
      place('ic-cd4013-1', 'b', 10000),
      place('ic-cd4013-1', 'c', 15000),
    );
    expect([des(d, 'a'), des(d, 'b'), des(d, 'c')]).toEqual(['DD1.1', 'DD1.2', 'DD2.1']);
    expect(symOf(d, 'b')).toBe('ic-cd4013-2');
    const pins = (id: string) => getSymbol(id).pins.map((p) => p.id);
    expect(pins('ic-cd4013-1')).toEqual(expect.arrayContaining(['vdd', 'vss']));
    expect(pins('ic-cd4013-2')).not.toContain('vdd');
    expect(pins('ic-cd40106-1')).toEqual(expect.arrayContaining(['vdd', 'vss']));
    expect(pins('ic-cd40106-2')).toEqual(['a', 'y']);
    valid(d);
  });

  it('a wire on the supply keeps DD1.1 from turning into DD1.2, and its copy from joining as DD1.2', () => {
    let d = run(newDocument(), place('ic-cd4013-1', 'a'));
    const vdd = pinPosition(d, findPart(d, 'a'), 'vdd');
    d = addWire({
      id: 'w',
      a: { kind: 'pin', part: 'a', pin: 'vdd' },
      b: { kind: 'free', at: { x: vdd.x, y: vdd.y - 1000 } },
      bends: [],
    })(d);
    const els = elementsLike(getSymbol('ic-cd4013-1'));
    expect(() => setDesignator('a', 'DD1.2', els)(d)).toThrow(
      expect.objectContaining({ code: 'designator-pins' }),
    );
    const clip = copySelection(d, [
      { kind: 'part', id: 'a' },
      { kind: 'wire', id: 'w' },
    ]);
    let n = 0;
    const pasted = pasteClip(d, clip, { x: 0, y: 5000 }, () => `x${++n}`, elementsLike).doc;
    expect(pasted.parts.map((p) => p.designator)).toEqual(['DD1.1', 'DD2.1']);
    valid(pasted);
  });

  it('a package number is taken by its elements: a plain chip gets the next number', () => {
    const d = run(
      newDocument(),
      place('ic-cd40106-1', 'a'),
      addPart(getSymbol('ic-cd4017'), at(10000), 'cnt'),
      place('ic-cd4013-1', 'ff', 15000),
    );
    expect([des(d, 'a'), des(d, 'cnt'), des(d, 'ff')]).toEqual(['DD1.1', 'DD2', 'DD3.1']);
    valid(d);
  });

  it('a different chip never joins a package of another one', () => {
    const d = run(newDocument(), place('ic-cd4013-1', 'ff'), place('ic-cd40106-1', 'inv', 10000));
    expect(des(d, 'inv')).toBe('DD2.1');
  });

  it('edits the designator: another element of the same kind swaps the symbol, wires stay', () => {
    let d = run(newDocument(), place('ic-cd4013-1', 'a'));
    const q = pinPosition(d, findPart(d, 'a'), 'q');
    d = addWire({
      id: 'w',
      a: { kind: 'pin', part: 'a', pin: 'q' },
      b: { kind: 'free', at: { x: q.x + 1000, y: q.y } },
      bends: [],
    })(d);
    d = setDesignator('a', 'DD1.2', elementsLike(getSymbol('ic-cd4013-1')))(d);
    expect(des(d, 'a')).toBe('DD1.2');
    expect(symOf(d, 'a')).toBe('ic-cd4013-2');
    expect(d.wires).toHaveLength(1);
    valid(d);
  });

  it('rejects an element of another kind, a taken element, a foreign package and a bare number', () => {
    const d = run(
      newDocument(),
      place('ic-cd4013-1', 'a'),
      place('ic-cd4013-1', 'b', 10000),
      place('ic-cd40106-1', 'inv', 15000),
      addPart(getSymbol('ic-cd4017'), at(20000), 'cnt'),
    );
    const els = elementsLike(getSymbol('ic-cd4013-1'));
    const code = (c: Command) => {
      try {
        c(d);
        return 'ok';
      } catch (e) {
        return (e as { code: string }).code;
      }
    };
    expect(code(setDesignator('a', 'DD1.3', els))).toBe('designator-format');
    expect(code(setDesignator('a', 'DD1.2', els))).toBe('designator-taken');
    expect(code(setDesignator('a', 'DD2.1', els))).toBe('designator-taken');
    expect(code(setDesignator('a', 'DD3.1', els))).toBe('designator-taken');
    expect(code(setDesignator('a', 'DD7', els))).toBe('designator-format');
    expect(code(setDesignator('cnt', 'DD2', []))).toBe('designator-taken');
    expect(code(setDesignator('a', 'DDX5.1', els))).toBe('designator-format');
    expect(code(setDesignator('a', 'DD5.1', els))).toBe('ok');
  });

  it('the marking is common to the package', () => {
    let d = run(
      newDocument(),
      place('ic-cd4013-1', 'a'),
      place('ic-cd4013-1', 'b', 10000),
      setValue('a', 'К561ТМ2'),
    );
    expect(findPart(d, 'b').value).toBe('К561ТМ2');
    d = setDesignator('b', 'DD2.2', elementsLike(getSymbol('ic-cd4013-1')))(d);
    d = place('ic-cd4013-1', 'c', 15000)(d);
    expect(des(d, 'c')).toBe('DD1.2');
    expect(findPart(d, 'c').value).toBe('К561ТМ2');
  });

  it('the parts list has one row per package', () => {
    const d = run(
      newDocument(),
      place('ic-cd4013-1', 'a'),
      place('ic-cd4013-1', 'b', 10000),
      place('ic-ne556-1', 't', 20000),
      addPart(getSymbol('resistor'), at(25000), 'r'),
    );
    expect(bomLines(d).map((l) => [l.name, l.value])).toEqual([
      ['DA1', 'NE556'],
      ['DD1', 'CD4013'],
      ['R1', '1к'],
    ]);
  });

  it('pastes a package as a whole: a conflict gives all its elements one new number', () => {
    let d = run(newDocument(), place('ic-cd4013-1', 'a'), place('ic-cd4013-1', 'b', 10000));
    const clip = copySelection(d, [
      { kind: 'part', id: 'a' },
      { kind: 'part', id: 'b' },
    ]);
    let n = 0;
    d = pasteClip(d, clip, { x: 0, y: 5000 }, () => `x${++n}`).doc;
    expect(d.parts.slice(2).map((p) => p.designator)).toEqual(['DD2.1', 'DD2.2']);
    valid(d);
  });

  it('checks the element suffix and the package chip', () => {
    const d = run(newDocument(), place('ic-cd4013-1', 'a'), place('ic-cd40106-1', 'b', 10000));
    const broken: Doc = {
      ...d,
      parts: d.parts.map((p) => (p.id === 'b' ? { ...p, designator: 'DD1.2' } : p)),
    };
    expect(checkInvariants(broken).join('\n')).toMatch(/package DD1/);
    const wrongN: Doc = {
      ...d,
      parts: d.parts.map((p) => (p.id === 'a' ? { ...p, designator: 'DD1.2' } : p)),
    };
    expect(checkInvariants(wrongN).join('\n')).toMatch(/element/);
  });

  it('an old schematic with a plain part named DD1.1 by hand stays valid', () => {
    let d = run(newDocument(), addPart(parseSymbol(legacyCd4013), at(5000), 'old'));
    d = setDesignator('old', 'DD1.1')(d);
    expect(des(d, 'old')).toBe('DD1.1');
    valid(d);
    // A new element does not join the plain part's number.
    d = place('ic-cd4013-1', 'a', 15000)(d);
    expect(des(d, 'a')).toBe('DD2.1');
    valid(d);
  });

  it('two packages pasted where both numbers are taken get two different new numbers', () => {
    let d = run(
      newDocument(),
      place('ic-cd4013-1', 'a'),
      place('ic-cd4013-1', 'b', 10000),
      place('ic-cd4013-1', 'c', 15000),
    );
    const clip = copySelection(d, [
      { kind: 'part', id: 'a' },
      { kind: 'part', id: 'c' },
    ]);
    let n = 0;
    d = pasteClip(d, clip, { x: 0, y: 5000 }, () => `x${++n}`).doc;
    expect(d.parts.slice(3).map((p) => p.designator)).toEqual(['DD3.1', 'DD4.1']);
    valid(d);
  });

  it('a copy of a plain part named DD1.1 by hand gets a new number', () => {
    let d = run(newDocument(), addPart(parseSymbol(legacyCd4013), at(5000), 'old'));
    d = setDesignator('old', 'DD1.1')(d);
    let n = 0;
    d = pasteClip(
      d,
      copySelection(d, [{ kind: 'part', id: 'old' }]),
      { x: 0, y: 5000 },
      () => `x${++n}`,
    ).doc;
    expect(d.parts.map((p) => p.designator)).toEqual(['DD1.1', 'DD2']);
    valid(d);
  });

  it('a copy of one element takes the next free element of its kind (Mod+D on an inverter)', () => {
    let d = run(newDocument(), place('ic-cd40106-1', 'a'));
    let n = 0;
    const dup = (doc: Doc, id: string) =>
      pasteClip(
        doc,
        copySelection(doc, [{ kind: 'part', id }]),
        { x: 0, y: 2500 },
        () => `x${++n}`,
        elementsLike,
      ).doc;
    d = dup(d, 'a');
    d = dup(d, 'x1');
    expect(d.parts.map((p) => [p.designator, p.symbol])).toEqual([
      ['DD1.1', 'ic-cd40106-1'],
      ['DD1.2', 'ic-cd40106-2'],
      ['DD1.3', 'ic-cd40106-3'],
    ]);
    // A full package: the copy opens the next one.
    let f = run(newDocument(), place('ic-cd4013-1', 'a'), place('ic-cd4013-1', 'b', 10000));
    f = pasteClip(
      f,
      copySelection(f, [{ kind: 'part', id: 'b' }]),
      { x: 0, y: 5000 },
      () => 'c',
      elementsLike,
    ).doc;
    expect(f.parts.map((p) => p.designator)).toEqual(['DD1.1', 'DD1.2', 'DD2.1']);
    valid(d);
    valid(f);
  });
});

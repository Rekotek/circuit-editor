import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { setTitle } from '../commands/sheet.ts';
import type { Doc, Wire } from '../model/document.ts';
import { EditorStore } from './store.ts';

/** "Ответвления и узел": nodes e5 (95, 50) and e11 (130, 50) on the top bus, wire e6 between them. */
const example = (): Doc =>
  JSON.parse(
    readFileSync(new URL('../../examples/branches-and-node.json', import.meta.url), 'utf8'),
  ).document as Doc;

const stub: Wire = {
  id: 'stub',
  a: { kind: 'node', node: 'e5' },
  b: { kind: 'free', at: { x: 11000, y: 5000 } },
  bends: [],
};

const store = (doc: Doc) => {
  let n = 0;
  return new EditorStore(doc, { newId: () => `m${++n}`, checkInvariants: true });
};

describe('a committed step merges wires of one net laid over each other (ADR-029)', () => {
  it('a command that lays a wire over the bus leaves one wire there; undo brings it back', () => {
    const doc = example();
    const s = store(doc);
    expect(s.run((d) => ({ ...d, wires: [...d.wires, stub] }))).toBe(true);
    expect(
      s
        .getState()
        .doc.wires.map((w) => w.id)
        .sort(),
    ).toEqual(doc.wires.map((w) => w.id).sort());
    s.undo();
    expect(s.getState().doc).toBe(doc);
  });

  it('an overlap already in the document goes with the next change (the owner sheet, 2026-11-26)', () => {
    const s = store({ ...example(), wires: [...example().wires, stub] });
    s.run(setTitle('Ответвления'));
    expect(s.getState().doc.wires.find((w) => w.id === 'stub')).toBeUndefined();
  });

  it('a command that changes nothing records no step', () => {
    const doc = { ...example(), wires: [...example().wires, stub] };
    const s = store(doc);
    s.run((d) => d);
    expect(s.getState().doc).toBe(doc);
    expect(s.getState().canUndo).toBe(false);
  });
});

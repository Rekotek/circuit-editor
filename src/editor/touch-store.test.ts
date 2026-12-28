import { describe, expect, it } from 'vitest';
import { newDocument } from '../model/document.ts';
import { pinPosition } from '../model/geometry.ts';
import type { Point } from '../units/index.ts';
import { EditorStore } from './store.ts';

// Store queries and options used by finger input (ADR-032). The mouse never passes them.
const R = { pin: 100, wire: 80, part: 100, text: 0 };
const fresh = () => {
  let n = 0;
  return new EditorStore(newDocument(), { newId: () => `t${++n}`, checkInvariants: true });
};
const click = (s: EditorStore, p: Point) => {
  s.pointerDown(p, R);
  s.pointerUp();
};
const placeLamp = (s: EditorStore, at: Point) => {
  s.setTool({ kind: 'place', symbol: 'lamp', rotation: 0, mirror: false });
  click(s, at);
  s.key('escape');
  return s.getState().doc.parts[s.getState().doc.parts.length - 1]!;
};

describe('touch: one part per tap', () => {
  it('with `once` the part is placed, selected, and the tool becomes «Выбор»', () => {
    const s = fresh();
    s.setTool({ kind: 'place', symbol: 'lamp', rotation: 0, mirror: false });
    s.pointerDown({ x: 5000, y: 5000 }, R, { once: true });
    s.pointerUp();
    const st = s.getState();
    expect(st.doc.parts).toHaveLength(1);
    expect(st.tool.kind).toBe('select');
    expect(st.selection).toEqual([{ kind: 'part', id: st.doc.parts[0]!.id }]);
    expect(st.canUndo).toBe(true);
  });

  it('without it the tool stays on and the selection is untouched (the mouse)', () => {
    const s = fresh();
    s.setTool({ kind: 'place', symbol: 'lamp', rotation: 0, mirror: false });
    click(s, { x: 5000, y: 5000 });
    click(s, { x: 10000, y: 5000 });
    const st = s.getState();
    expect(st.doc.parts).toHaveLength(2);
    expect(st.tool.kind).toBe('place');
    expect(st.selection).toEqual([]);
  });
});

describe('touch: grabsSelected', () => {
  it('a selected part is grabbed; an unselected one and empty space are not', () => {
    const s = fresh();
    const a = placeLamp(s, { x: 5000, y: 5000 });
    placeLamp(s, { x: 12000, y: 5000 });
    const body = { x: 5000, y: 5200 };
    expect(s.grabsSelected(body, R)).toBe(false);
    click(s, body);
    expect(s.getState().selection).toEqual([{ kind: 'part', id: a.id }]);
    expect(s.grabsSelected(body, R)).toBe(true);
    expect(s.grabsSelected({ x: 12000, y: 5200 }, R)).toBe(false);
    expect(s.grabsSelected({ x: 2000, y: 12000 }, R)).toBe(false);
  });

  it('a pin of a selected part starts a wire, as pointer-down does: not a grab', () => {
    const s = fresh();
    const a = placeLamp(s, { x: 5000, y: 5000 });
    s.select([{ kind: 'part', id: a.id }]);
    const p = pinPosition(s.getState().doc, a, '1');
    expect(s.grabsSelected(p, R)).toBe(false);
  });

  it('no grab outside «Выбор»', () => {
    const s = fresh();
    const a = placeLamp(s, { x: 5000, y: 5000 });
    s.setTool({ kind: 'wire' });
    // setTool clears the selection: select again, so only the tool guard can refuse.
    s.select([{ kind: 'part', id: a.id }]);
    expect(s.grabsSelected({ x: 5000, y: 5200 }, R)).toBe(false);
  });

  it('no grab while a wire is drawn in «Выбор»', () => {
    const s = fresh();
    const a = placeLamp(s, { x: 5000, y: 5000 });
    const b = placeLamp(s, { x: 12000, y: 5000 });
    // A click on a pin in «Выбор» starts a wire draft (and clears the selection).
    click(s, pinPosition(s.getState().doc, b, '1'));
    expect(s.getState().wire).not.toBeNull();
    expect(s.getState().tool.kind).toBe('select');
    s.select([{ kind: 'part', id: a.id }]);
    expect(s.grabsSelected({ x: 5000, y: 5200 }, R)).toBe(false);
  });

  it('the free end of a selected wire is grabbed, of an unselected one not', () => {
    const s = fresh();
    s.setTool({ kind: 'wire' });
    click(s, { x: 2000, y: 2000 });
    click(s, { x: 6000, y: 2000 });
    s.secondaryClick();
    const w = s.getState().doc.wires[0]!;
    s.select([]);
    expect(s.grabsSelected({ x: 6000, y: 2000 }, R)).toBe(false);
    s.select([{ kind: 'wire', id: w.id }]);
    expect(s.grabsSelected({ x: 6000, y: 2000 }, R)).toBe(true);
    // The middle of the selected wire: its segment is dragged.
    expect(s.grabsSelected({ x: 4000, y: 2000 }, R)).toBe(true);
  });

  it('asks without changing the state', () => {
    const s = fresh();
    placeLamp(s, { x: 5000, y: 5000 });
    const before = s.getState();
    s.grabsSelected({ x: 5000, y: 5200 }, R);
    expect(s.getState()).toBe(before);
  });
});

describe('touch: pointerLeave', () => {
  it('drops the hover and the cursor', () => {
    const s = fresh();
    placeLamp(s, { x: 5000, y: 5000 });
    s.setTool({ kind: 'wire' });
    const p = pinPosition(s.getState().doc, s.getState().doc.parts[0]!, '1');
    s.pointerMove(p, R);
    expect(s.getState().hover).not.toBeNull();
    s.pointerLeave();
    expect(s.getState().hover).toBeNull();
    expect(s.getState().cursor).toBeNull();
  });

  it('keeps the wire draft and its cursor while a wire is drawn', () => {
    const s = fresh();
    s.setTool({ kind: 'wire' });
    click(s, { x: 2000, y: 2000 });
    click(s, { x: 6000, y: 2000 });
    const wire = s.getState().wire;
    s.pointerLeave();
    expect(s.getState().wire).toBe(wire);
    expect(s.getState().cursor).toEqual({ x: 6000, y: 2000 });
  });
});

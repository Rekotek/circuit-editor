import { describe, expect, it } from 'vitest';
import { netsOf } from '../model/connectivity.ts';
import { newDocument } from '../model/document.ts';
import { endPosition, findPart, pinPosition } from '../model/geometry.ts';
import { EXAMPLES } from '../examples/index.ts';
import { checkInvariants } from '../model/invariants.ts';
import type { Point } from '../units/index.ts';
import { isTextInput, keyAction, type KeyInput } from './keys.ts';
import { addPart, addWire, setBase } from '../commands/commands.ts';
import { getSymbol } from '../catalog/index.ts';
import { setTitle } from '../commands/sheet.ts';
import { EditorStore } from './store.ts';
import { fitPage, toScreen, toSheet, zoomAt, zoomPercent, SCALE_AT_100 } from './viewport.ts';
import { previewPath } from './wire-tool.ts';
import { isOrthogonalPath, wirePoints } from '../model/geometry.ts';
import { busBranchDoc } from '../test-support/fixtures.ts';
import type { Wire } from '../model/document.ts';
import { touches } from '../model/warnings.ts';

const key = (code: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  code,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  target: null,
  ...mods,
});

describe('keys', () => {
  it('maps physical keys, whatever the layout', () => {
    // Russian layout: key is "ц", code is still KeyW.
    expect(keyAction({ ...key('KeyW'), key: 'ц' } as KeyInput, true)).toBe('wire');
    expect(keyAction(key('KeyR'), false)).toBe('rotate');
    expect(keyAction(key('Escape'), true)).toBe('escape');
    expect(keyAction(key('Backspace'), true)).toBe('delete');
  });

  it('Mod is ⌘ on macOS and Ctrl elsewhere; Ctrl+Y redo only off macOS', () => {
    expect(keyAction(key('KeyZ', { metaKey: true }), true)).toBe('undo');
    expect(keyAction(key('KeyZ', { metaKey: true, shiftKey: true }), true)).toBe('redo');
    expect(keyAction(key('KeyZ', { ctrlKey: true }), true)).toBeNull();
    expect(keyAction(key('KeyZ', { ctrlKey: true }), false)).toBe('undo');
    expect(keyAction(key('KeyY', { ctrlKey: true }), false)).toBe('redo');
    expect(keyAction(key('KeyY', { metaKey: true }), true)).toBeNull();
    expect(keyAction(key('Digit0', { metaKey: true }), true)).toBe('fit');
  });

  it('plain arrows nudge; not with a modifier, not in a field, a radio or a slider', () => {
    expect(keyAction(key('ArrowLeft'), true)).toBe('nudge-left');
    expect(keyAction(key('ArrowRight'), false)).toBe('nudge-right');
    expect(keyAction(key('ArrowUp'), true)).toBe('nudge-up');
    expect(keyAction(key('ArrowDown'), true)).toBe('nudge-down');
    expect(keyAction(key('ArrowLeft', { shiftKey: true }), true)).toBeNull();
    expect(keyAction(key('ArrowLeft', { metaKey: true }), true)).toBeNull();
    expect(keyAction(key('ArrowLeft', { altKey: true }), true)).toBeNull();
    expect(keyAction(key('ArrowLeft', { target: { tagName: 'INPUT' } }), true)).toBeNull();
    // A radio keeps its arrows, though the editor's letters work while it has the focus.
    const radio = { tagName: 'INPUT', type: 'radio' };
    expect(keyAction(key('KeyR', { target: radio }), true)).toBe('rotate');
    expect(keyAction(key('ArrowDown', { target: radio }), true)).toBeNull();
    expect(keyAction(key('ArrowDown', { target: { tagName: 'BUTTON' } }), true)).toBe('nudge-down');
    // A checkbox has no use for arrows: after a click on it they still move the selection.
    const box = { tagName: 'INPUT', type: 'checkbox' };
    expect(keyAction(key('ArrowDown', { target: box }), true)).toBe('nudge-down');
    expect(
      keyAction(key('ArrowUp', { target: { tagName: 'INPUT', type: 'range' } }), true),
    ).toBeNull();
  });

  it('leaves text fields alone', () => {
    const input = { tagName: 'INPUT' };
    expect(isTextInput(input)).toBe(true);
    expect(keyAction(key('KeyR', { target: input }), true)).toBeNull();
    expect(keyAction(key('Backspace', { target: { tagName: 'TEXTAREA' } }), true)).toBeNull();
    expect(
      keyAction(key('KeyR', { target: { tagName: 'DIV', isContentEditable: true } }), true),
    ).toBeNull();
  });
});

describe('viewport', () => {
  it('zoom around the cursor keeps the sheet point under it', () => {
    const v = fitPage({ width: 21000, height: 14800 }, { w: 1000, h: 700 });
    const at = { x: 321, y: 123 };
    const before = toSheet(v, at);
    const z = zoomAt(v, at, 2.5);
    const after = toScreen(z, before);
    expect(after.x).toBeCloseTo(at.x, 9);
    expect(after.y).toBeCloseTo(at.y, 9);
    expect(zoomPercent({ scale: SCALE_AT_100, ox: 0, oy: 0 })).toBeCloseTo(100, 9);
  });
});

describe('wire tool', () => {
  it('preview leg is orthogonal and follows the larger mouse offset', () => {
    expect(previewPath([{ x: 0, y: 0 }], { x: 1000, y: 250 })).toEqual([
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 250 },
    ]);
    expect(previewPath([{ x: 0, y: 0 }], { x: 250, y: 1000 })).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 1000 },
      { x: 250, y: 1000 },
    ]);
    expect(isOrthogonalPath(previewPath([{ x: 0, y: 0 }], { x: -750, y: 500 }))).toBe(true);
  });
});

describe('editor store: the stage 1 circuit by pointer input', () => {
  const R = { pin: 100, wire: 80, part: 100, text: 0 };
  let n = 0;
  const store = new EditorStore(newDocument(), { newId: () => `id${++n}`, checkInvariants: true });
  const click = (p: Point) => {
    store.pointerDown(p, R);
    store.pointerUp();
  };
  const place = (symbol: string, p: Point) => {
    store.setTool({ kind: 'place', symbol, rotation: 0, mirror: false });
    click(p);
    store.key('escape');
  };
  const pin = (designatorOrId: string, pinId: string): Point => {
    const d = store.getState().doc;
    const part = d.parts.find((p) => p.designator === designatorOrId || p.id === designatorOrId)!;
    return pinPosition(d, part, pinId);
  };

  it('places parts, draws wires pin to pin, moves and rotates the lamp, undoes', () => {
    place('battery-pack', { x: 5000, y: 7500 });
    place('switch-spst', { x: 10000, y: 5000 });
    place('lamp', { x: 15000, y: 7500 });
    place('ground', { x: 7500, y: 9250 });
    expect(store.getState().doc.parts.map((p) => p.designator)).toEqual([
      'GB1',
      'SA1',
      'HL1',
      null,
    ]);
    const gnd = store.getState().doc.parts[3]!.id;

    // GB1+ → up → SA1.1 (corner by a click), SA1.2 → HL1.1, HL1.2 → GB1−, GB1− → ground.
    click(pin('GB1', '+'));
    click({ x: 4000, y: 5000 });
    click(pin('SA1', '1'));
    click(pin('SA1', '2'));
    click(pin('HL1', '1'));
    click(pin('HL1', '2'));
    click({ x: 16000, y: 11000 });
    click({ x: 6000, y: 11000 });
    click(pin('GB1', '-'));
    click(pin('GB1', '-'));
    click({ x: 7500, y: 7500 });
    click(pin(gnd, 'gnd'));
    const d = store.getState().doc;
    expect(d.wires).toHaveLength(4);
    expect(checkInvariants(d)).toEqual([]);
    const nets = netsOf(d);
    const hl = d.parts.find((p) => p.designator === 'HL1')!.id;
    const sa = d.parts.find((p) => p.designator === 'SA1')!.id;
    const gb = d.parts.find((p) => p.designator === 'GB1')!.id;
    expect(nets).toContainEqual([`${gb}:+`, `${sa}:1`].sort());
    expect(nets).toContainEqual([`${hl}:1`, `${sa}:2`].sort());
    expect(nets).toContainEqual([`${gb}:-`, `${gnd}:gnd`, `${hl}:2`].sort());

    // Drag the lamp by 5 mm right, 2.5 mm down: one history step.
    const steps = () => store.getState().revision;
    const r0 = steps();
    const grab = { x: 15000, y: 7700 };
    store.pointerDown(grab, R);
    store.pointerMove({ x: 17000, y: 8000 }, R);
    store.pointerMove({ x: 15500, y: 7950 }, R);
    store.pointerUp();
    expect(steps()).toBe(r0 + 1);
    expect(findPart(store.getState().doc, hl)).toMatchObject({ x: 15500, y: 7750 });
    store.key('rotate');
    expect(findPart(store.getState().doc, hl).rotation).toBe(90);
    expect(netsOf(store.getState().doc)).toEqual(nets);
    expect(checkInvariants(store.getState().doc)).toEqual([]);

    store.undo();
    store.undo();
    expect(findPart(store.getState().doc, hl)).toMatchObject({ x: 15000, y: 7500, rotation: 0 });
    expect(JSON.stringify(store.getState().doc)).toBe(JSON.stringify(d));
  });

  it('a click on the start pin does not create a wire; Esc ends a wire as a free end', () => {
    const before = store.getState().doc.wires.length;
    click(pin('HL1', '1'));
    click(pin('HL1', '1'));
    expect(store.getState().wire).not.toBeNull();
    click({ x: 12500, y: 12500 });
    store.key('escape');
    const d = store.getState().doc;
    expect(d.wires).toHaveLength(before + 1);
    expect(d.wires[d.wires.length - 1]!.b).toEqual({ kind: 'free', at: { x: 12500, y: 12500 } });
  });

  it('a click on a part with a small mouse jitter is a selection, not a history step', () => {
    const before = store.getState();
    const hl = before.doc.parts.find((p) => p.designator === 'HL1')!;
    const grab = { x: hl.x, y: hl.y + 200 };
    store.pointerDown(grab, R);
    store.pointerMove({ x: grab.x + 40, y: grab.y - 30 }, R);
    store.pointerUp();
    const after = store.getState();
    expect(after.selection).toEqual([{ kind: 'part', id: hl.id }]);
    expect(after.revision).toBe(before.revision);
    expect(after.doc).toBe(before.doc);
  });
});

describe('editor store: arrows nudge the selection (ADR-033)', () => {
  const R = { pin: 100, wire: 80, part: 100, text: 0 };
  let n = 0;
  const store = new EditorStore(newDocument(), { newId: () => `n${++n}`, checkInvariants: true });
  const click = (p: Point) => {
    store.pointerDown(p, R);
    store.pointerUp();
  };
  const place = (symbol: string, p: Point) => {
    store.setTool({ kind: 'place', symbol, rotation: 0, mirror: false });
    click(p);
    store.key('escape');
  };
  const rev = () => store.getState().revision;
  const part = (d: string) => store.getState().doc.parts.find((p) => p.designator === d)!;
  const pinAt = (d: string, pinId: string) => pinPosition(store.getState().doc, part(d), pinId);

  it('one grid step per press, one history step each; wires follow', () => {
    place('battery-pack', { x: 5000, y: 7500 });
    place('lamp', { x: 15000, y: 7500 });
    click(pinAt('GB1', '+'));
    click(pinAt('HL1', '1'));
    const nets = netsOf(store.getState().doc);
    click({ x: 15000, y: 7700 });
    expect(store.getState().selection).toEqual([{ kind: 'part', id: part('HL1').id }]);
    const r0 = rev();
    store.key('nudge-right');
    store.key('nudge-right');
    store.key('nudge-down');
    expect(part('HL1')).toMatchObject({ x: 15500, y: 7750 });
    expect(rev()).toBe(r0 + 3);
    store.key('nudge-left');
    store.key('nudge-up');
    expect(part('HL1')).toMatchObject({ x: 15250, y: 7500 });
    const d = store.getState().doc;
    expect(netsOf(d)).toEqual(nets);
    expect(checkInvariants(d)).toEqual([]);
    for (const w of d.wires) expect(isOrthogonalPath(wirePoints(d, w))).toBe(true);
    expect(store.getState().selection).toEqual([{ kind: 'part', id: part('HL1').id }]);
    store.undo();
    expect(part('HL1')).toMatchObject({ x: 15250, y: 7750 });
  });

  it('two parts and a text block move together', () => {
    store.setTool({ kind: 'text' });
    click({ x: 3000, y: 2000 });
    const text = store.getState().doc.texts[0]!;
    const ids = [part('GB1').id, part('HL1').id];
    const at = ids.map((id) => findPart(store.getState().doc, id));
    store.select([
      { kind: 'part', id: ids[0]! },
      { kind: 'part', id: ids[1]! },
      { kind: 'text', id: text.id },
    ]);
    const nets = netsOf(store.getState().doc);
    const r0 = rev();
    store.key('nudge-up');
    const d = store.getState().doc;
    expect(rev()).toBe(r0 + 1);
    ids.forEach((id, i) =>
      expect(findPart(d, id)).toMatchObject({ x: at[i]!.x, y: at[i]!.y - 250 }),
    );
    expect(d.texts[0]).toMatchObject({ x: text.x, y: text.y - 250 });
    expect(netsOf(d)).toEqual(nets);
    expect(checkInvariants(d)).toEqual([]);
    store.undo();
  });

  it('does nothing with no selection, in another tool, while a wire is drawn or dragged', () => {
    const before = store.getState().doc;
    const r0 = rev();
    store.key('escape');
    expect(store.getState().selection).toEqual([]);
    store.key('nudge-right');
    click({ x: 15250, y: 7700 });
    // Another tool and a wire being drawn clear the selection; a selection set all the same
    // (the panel) is not moved either.
    const lamp = [{ kind: 'part' as const, id: part('HL1').id }];
    store.setTool({ kind: 'wire' });
    store.select(lamp);
    store.key('nudge-right');
    store.key('escape');
    // A wire started from a pin in "Выбор".
    click(pinAt('GB1', '-'));
    expect(store.getState().wire).not.toBeNull();
    store.select(lamp);
    store.key('nudge-right');
    store.key('escape');
    // A drag in progress.
    store.pointerDown({ x: 15250, y: 7700 }, R);
    store.pointerMove({ x: 15750, y: 7700 }, R);
    store.key('nudge-down');
    store.cancelDrag();
    expect(store.getState().doc).toBe(before);
    expect(rev()).toBe(r0);
  });
});

describe('editor store: arrows and a single selected wire (ADR-033)', () => {
  const R = { pin: 100, wire: 80, part: 100, text: 0 };
  let n = 0;
  const store = new EditorStore(newDocument(), { newId: () => `w${++n}`, checkInvariants: true });
  const click = (p: Point) => {
    store.pointerDown(p, R);
    store.pointerUp();
  };
  const place = (symbol: string, p: Point) => {
    store.setTool({ kind: 'place', symbol, rotation: 0, mirror: false });
    click(p);
    store.key('escape');
  };
  const rev = () => store.getState().revision;
  const part = (d: string) => store.getState().doc.parts.find((p) => p.designator === d)!;
  const pinAt = (d: string, pinId: string) => pinPosition(store.getState().doc, part(d), pinId);

  it('a wire fixed at both ends stays: no history step', () => {
    place('battery-pack', { x: 5000, y: 7500 });
    place('lamp', { x: 15000, y: 7500 });
    click(pinAt('GB1', '+'));
    click(pinAt('HL1', '1'));
    const w = store.getState().doc.wires[0]!;
    store.select([{ kind: 'wire', id: w.id }]);
    const before = store.getState().doc;
    const r0 = rev();
    store.key('nudge-down');
    expect(rev()).toBe(r0);
    expect(JSON.stringify(store.getState().doc)).toBe(JSON.stringify(before));
  });

  it('a wire with a free end: the free end moves, the fixed one stays, nothing connects', () => {
    const from = pinAt('GB1', '-');
    click(from);
    click({ x: from.x, y: from.y + 1000 });
    store.key('escape');
    const d0 = store.getState().doc;
    const w = d0.wires.find((x) => x.a.kind === 'free' || x.b.kind === 'free')!;
    store.select([{ kind: 'wire', id: w.id }]);
    const nets = netsOf(d0);
    const r0 = rev();
    store.key('nudge-down');
    const d = store.getState().doc;
    expect(rev()).toBe(r0 + 1);
    const moved = d.wires.find((x) => x.id === w.id)!;
    const pts = wirePoints(d, moved);
    expect(pts[0]).toEqual(from);
    expect(pts[pts.length - 1]).toEqual({ x: from.x, y: from.y + 1250 });
    expect(isOrthogonalPath(pts)).toBe(true);
    expect(checkInvariants(d)).toEqual([]);
    expect(netsOf(d)).toEqual(nets);
  });
});

describe('editor store: refusals and cancels', () => {
  const R = { pin: 100, wire: 80, part: 100, text: 0 };
  const fresh = () => {
    let n = 0;
    return new EditorStore(newDocument(), { newId: () => `x${++n}`, checkInvariants: true });
  };
  const click = (s: EditorStore, p: Point) => {
    s.pointerDown(p, R);
    s.pointerUp();
  };

  it('Esc during a drag puts the part back and records nothing', () => {
    const s = fresh();
    s.setTool({ kind: 'place', symbol: 'lamp', rotation: 0, mirror: false });
    click(s, { x: 5000, y: 5000 });
    s.key('escape');
    const before = s.getState();
    s.pointerDown({ x: 5000, y: 5200 }, R);
    s.pointerMove({ x: 7000, y: 6200 }, R);
    expect(s.getState().doc).not.toBe(before.doc);
    s.key('escape');
    s.pointerUp();
    expect(s.getState().doc).toBe(before.doc);
    expect(s.getState().revision).toBe(before.revision);
  });

  it('a refused wire keeps the draft; the refusal message clears on the next selection', () => {
    const s = fresh();
    s.setTool({ kind: 'wire' });
    click(s, { x: 2000, y: 2000 });
    click(s, { x: 4000, y: 2000 });
    click(s, { x: 2000, y: 2000 }); // back to the start: path ends where it began
    click(s, { x: 2000, y: 2000 }); // finish here → refused (both ends the same free point)
    expect(s.getState().message?.code).toBe('bad-wire');
    expect(s.getState().wire).not.toBeNull();
    s.key('escape'); // Esc leaves the draft even when refused
    expect(s.getState().wire).toBeNull();
    s.setTool({ kind: 'select' });
    s.pointerDown({ x: 9000, y: 9000 }, R);
    s.pointerUp();
    expect(s.getState().message).toBeNull();
  });
});

// Owner, 2026-11-23: changes typed in the properties fields (text, line thickness) should show on
// the sheet at once, not only after Enter or a click elsewhere.
describe('editor store: a field previews its value', () => {
  it('shows the value at once with no history step; the commit is one step', () => {
    const doc = newDocument();
    const store = new EditorStore(doc, { checkInvariants: true });
    const st = () => store.getState();
    store.preview(setBase(30));
    store.preview(setBase(40));
    expect(st().doc.style.base).toBe(40);
    expect(store.committedDoc).toBe(doc);
    expect(st()).toMatchObject({ revision: 0, canUndo: false });
    expect(store.run(setBase(40))).toBe(true);
    expect(st()).toMatchObject({ revision: 1, canUndo: true });
    expect(st().doc).toBe(store.committedDoc);
    store.undo();
    expect(st().doc.style.base).toBe(doc.style.base);
  });

  it('a refused value, a refused commit and null all show the committed document', () => {
    const doc = newDocument();
    const store = new EditorStore(doc, { checkInvariants: true });
    const st = () => store.getState();
    store.preview(setTitle('Мигалка'));
    expect(st().doc.title).toBe('Мигалка');
    store.preview(setTitle('  ')); // refused while typing: the sheet shows the document
    expect(st().doc).toBe(doc);
    expect(st().message).toBeNull();
    store.preview(setTitle('Мигалка'));
    expect(store.run(setTitle(' '))).toBe(false);
    expect(st().doc).toBe(doc);
    store.preview(setTitle('Мигалка'));
    expect(store.run(setTitle(doc.title))).toBe(true); // the same as the document: no step
    expect(st()).toMatchObject({ doc, revision: 0 });
    store.preview(setTitle('Мигалка'));
    store.preview(null);
    expect(st().doc).toBe(doc);
  });
});

// Owner, 2026-11-23: pulling the free end of a wire back along it drew a new wire instead of
// shortening the old one (ADR-020).
describe('editor store: the free end of a wire', () => {
  const R = { pin: 100, wire: 80, part: 100, text: 0 };
  const setup = () => {
    let n = 0;
    return new EditorStore(busBranchDoc(), { newId: () => `e${++n}`, checkInvariants: true });
  };
  const right = (s: EditorStore) => {
    const d = s.getState().doc;
    return wirePoints(
      d,
      d.wires.find((w) => w.id === 'right')!,
    );
  };

  it('a drag back along the wire shortens it in one history step', () => {
    const s = setup();
    const before = s.getState();
    s.pointerDown({ x: 20000, y: 10000 }, R);
    s.pointerMove({ x: 19000, y: 10000 }, R);
    s.pointerMove({ x: 18000, y: 10030 }, R);
    expect(s.getState().wire).toBeNull();
    s.pointerUp();
    expect(right(s)).toEqual([
      { x: 15000, y: 10000 },
      { x: 18000, y: 10000 },
    ]);
    expect(s.getState().wire).toBeNull();
    expect(s.getState().selection).toEqual([{ kind: 'wire', id: 'right' }]);
    expect(s.getState().revision).toBe(before.revision + 1);
    expect(s.getState().hover).toBeNull(); // no mark left at the old place of the end
    s.undo();
    expect(s.getState().doc).toEqual(before.doc);
  });

  it('a click without a move starts a wire from the free end, as before', () => {
    const s = setup();
    const before = s.getState();
    s.pointerDown({ x: 20030, y: 10000 }, R);
    s.pointerUp();
    expect(s.getState().wire?.points).toEqual([{ x: 20000, y: 10000 }]);
    expect(s.getState().doc).toBe(before.doc);
    s.pointerDown({ x: 20000, y: 13000 }, R);
    s.pointerUp();
    s.key('escape');
    expect(s.getState().doc.wires.length).toBe(before.doc.wires.length);
    expect(right(s)).toEqual([
      { x: 15000, y: 10000 },
      { x: 20000, y: 10000 },
      { x: 20000, y: 13000 },
    ]);
  });

  it('a drag that comes back to the start is not a click: no wire, no history step', () => {
    const s = setup();
    const before = s.getState();
    s.pointerDown({ x: 20000, y: 10000 }, R);
    s.pointerMove({ x: 19000, y: 10000 }, R);
    s.pointerMove({ x: 20000, y: 10000 }, R);
    s.pointerUp();
    expect(s.getState().wire).toBeNull();
    expect(s.getState().revision).toBe(before.revision);
    expect(s.getState().doc).toBe(before.doc);
  });

  it('an end released on another wire connects to it: a T-branch with a node, one step', () => {
    let n = 0;
    const hook: Wire = {
      id: 'hook',
      // Free at the top: a wire from the lamp pin would run over `loop` and merge into it (ADR-029).
      a: { kind: 'free', at: { x: 8000, y: 1000 } },
      b: { kind: 'free', at: { x: 8000, y: 6000 } },
      bends: [],
    };
    const s = new EditorStore(busBranchDoc([hook]), {
      newId: () => `e${++n}`,
      checkInvariants: true,
    });
    const before = s.getState();
    s.pointerDown({ x: 8000, y: 6000 }, R);
    s.pointerMove({ x: 8000, y: 8000 }, R);
    s.pointerMove({ x: 8000, y: 10000 }, R);
    // The target under the end is marked before the release.
    expect(s.getState().hover?.target).toEqual({
      kind: 'wire',
      wire: 'left',
      at: { x: 8000, y: 10000 },
    });
    s.pointerUp();
    const d = s.getState().doc;
    const end = d.wires.find((w) => w.id === 'hook')!.b;
    expect(end.kind).toBe('node');
    expect(touches(d)).toEqual([]);
    expect(s.getState().revision).toBe(before.revision + 1);
    expect(s.getState().hover).toBeNull();
    s.undo();
    expect(s.getState().doc).toEqual(before.doc);
  });

  it('Esc during the drag puts the end back; a refused position keeps the last valid one', () => {
    const s = setup();
    const before = s.getState();
    s.pointerDown({ x: 20000, y: 10000 }, R);
    s.pointerMove({ x: 17000, y: 10000 }, R);
    s.pointerMove({ x: 12000, y: 10000 }, R); // past the node, on top of the bus: refused
    expect(right(s)[1]).toEqual({ x: 17000, y: 10000 });
    s.key('escape');
    s.pointerUp();
    expect(s.getState().doc).toBe(before.doc);
    expect(s.getState().wire).toBeNull();
  });
});

// Owner, 2026-11-24: the right mouse button works as Esc for a wire or a part being placed and
// switches to the "Выбор" tool; a junction can be deleted from the context menu.
describe('editor store: right mouse button and junction removal', () => {
  const R = { pin: 100, wire: 80, part: 100, text: 0 };
  const fresh = () => {
    let n = 0;
    return new EditorStore(newDocument(), { newId: () => `r${++n}`, checkInvariants: true });
  };
  const click = (s: EditorStore, p: Point) => {
    s.pointerDown(p, R);
    s.pointerUp();
  };

  it('while drawing a wire: the wire ends with a free end, the tool becomes "Выбор"', () => {
    const s = fresh();
    s.setTool({ kind: 'wire' });
    click(s, { x: 2000, y: 2000 });
    click(s, { x: 4000, y: 2000 });
    s.pointerMove({ x: 4000, y: 3000 }, R);
    expect(s.secondaryClick()).toBe(true);
    const st = s.getState();
    expect(st.wire).toBeNull();
    expect(st.tool.kind).toBe('select');
    expect(st.doc.wires).toHaveLength(1);
    expect(wirePoints(st.doc, st.doc.wires[0]!)).toEqual([
      { x: 2000, y: 2000 },
      { x: 4000, y: 2000 },
    ]);
  });

  it('a wire tool with no wire started, a part being placed: back to "Выбор", nothing added', () => {
    const s = fresh();
    s.setTool({ kind: 'wire' });
    expect(s.secondaryClick()).toBe(true);
    expect(s.getState().tool.kind).toBe('select');
    s.setTool({ kind: 'place', symbol: 'lamp', rotation: 0, mirror: false });
    s.pointerMove({ x: 5000, y: 5000 }, R);
    expect(s.secondaryClick()).toBe(true);
    expect(s.getState().tool.kind).toBe('select');
    expect(s.getState().doc.parts).toEqual([]);
  });

  it('a wire started from a pin in "Выбор" ends too; with nothing going on the menu opens', () => {
    const s = fresh();
    expect(s.secondaryClick()).toBe(false);
    s.setTool({ kind: 'place', symbol: 'lamp', rotation: 0, mirror: false });
    click(s, { x: 5000, y: 5000 });
    s.secondaryClick();
    const d = s.getState().doc;
    const lamp = d.parts[0]!;
    const p = pinPosition(d, lamp, '1');
    click(s, p);
    expect(s.getState().tool.kind).toBe('select');
    expect(s.getState().wire).not.toBeNull();
    s.pointerMove({ x: p.x, y: p.y + 2000 }, R);
    click(s, { x: p.x, y: p.y + 2000 });
    expect(s.secondaryClick()).toBe(true);
    expect(s.getState().wire).toBeNull();
    expect(s.getState().doc.wires).toHaveLength(1);
    expect(s.secondaryClick()).toBe(false);
  });

  it('removes the junction under the pointer as one undo step', () => {
    const s = fresh();
    s.setTool({ kind: 'wire' });
    click(s, { x: 1000, y: 2000 });
    click(s, { x: 5000, y: 2000 });
    s.secondaryClick();
    s.setTool({ kind: 'wire' });
    click(s, { x: 3000, y: 0 });
    click(s, { x: 3000, y: 4000 });
    s.secondaryClick();
    expect(s.junctionAt({ x: 3000, y: 2000 })).toBe(true);
    const joined = s.getState().doc;
    expect(joined.nodes).toHaveLength(1);
    expect(s.junctionUnder({ x: 3050, y: 2000 }, R)).toEqual({
      kind: 'node',
      node: joined.nodes[0]!.id,
    });
    expect(s.junctionUnder({ x: 4000, y: 2000 }, R)).toBeNull();
    expect(s.removeJunction({ kind: 'node', node: joined.nodes[0]!.id })).toBe(true);
    expect(s.getState().doc.nodes).toEqual([]);
    expect(s.getState().doc.wires).toHaveLength(2);
    s.undo();
    expect(s.getState().doc).toBe(joined);
  });

  it('offers "Удалить узел" on a pin with two wires and removes the dot there (owner, 2026-12-19)', () => {
    const pinEnd = { kind: 'pin' as const, part: 'r', pin: '2' };
    const free = (y: number) => ({ kind: 'free' as const, at: { x: 11000, y } });
    let doc = addPart(
      getSymbol('resistor'),
      { x: 10000, y: 10000, rotation: 0, mirror: false },
      'r',
    )(newDocument());
    doc = addWire({ id: 'up', a: free(8000), b: pinEnd, bends: [] })(doc);
    const one = new EditorStore(doc, { newId: () => 'q', checkInvariants: true });
    expect(one.junctionUnder({ x: 11050, y: 10000 }, R)).toBeNull();
    doc = addWire({ id: 'down', a: pinEnd, b: free(12000), bends: [] })(doc);
    const s = new EditorStore(doc, { newId: () => 'q', checkInvariants: true });
    const j = s.junctionUnder({ x: 11050, y: 10000 }, R);
    expect(j).toEqual({ kind: 'pin', part: 'r', pin: '2' });
    expect(s.removeJunction(j!)).toBe(true);
    expect(s.getState().doc.wires).toHaveLength(1);
    expect(touches(s.getState().doc)).toEqual([{ x: 11000, y: 10000 }]);
    s.undo();
    expect(s.getState().doc).toBe(doc);
  });

  it('finds the dot on a pin when another pin lies on the same spot', () => {
    const r = getSymbol('resistor');
    const at = (x: number) => ({ x, y: 10000, rotation: 0 as const, mirror: false });
    const free = (y: number) => ({ kind: 'free' as const, at: { x: 11000, y } });
    for (const owner of ['a', 'b']) {
      const p = { kind: 'pin' as const, part: owner, pin: owner === 'a' ? '2' : '1' };
      let doc = addPart(r, at(10000), 'a')(newDocument()); // a:2 at (11000, 10000)
      doc = addPart(r, at(12000), 'b')(doc); // b:1 on a:2
      doc = addWire({ id: 'up', a: free(8000), b: p, bends: [] })(doc);
      doc = addWire({ id: 'down', a: p, b: free(12000), bends: [] })(doc);
      const s = new EditorStore(doc, { newId: () => 'q', checkInvariants: true });
      expect(s.junctionUnder({ x: 11000, y: 10000 }, R)).toEqual(p);
    }
  });

  it('every dot on a pin in the examples offers «Удалить узел»', () => {
    for (const ex of EXAMPLES) {
      const doc = ex.build();
      const s = new EditorStore(doc, { newId: () => 'q', checkInvariants: true });
      const count = new Map<string, { at: Point; n: number }>();
      for (const e of doc.wires.flatMap((w) => [w.a, w.b])) {
        if (e.kind !== 'pin') continue;
        const k = `${e.part}:${e.pin}`;
        count.set(k, { at: endPosition(doc, e), n: (count.get(k)?.n ?? 0) + 1 });
      }
      for (const { at, n } of count.values()) {
        if (n >= 2) expect(s.junctionUnder(at, R), `${ex.id} ${at.x},${at.y}`).not.toBeNull();
      }
    }
  });

  it('knows a touch without connection under the pointer: the menu says «Соединить» (owner, 2026-12-19)', () => {
    const r = getSymbol('resistor');
    const at = (x: number) => ({ x, y: 10000, rotation: 0 as const, mirror: false });
    let doc = addPart(r, at(10000), 'a')(newDocument());
    doc = addPart(r, at(12000), 'b')(doc); // b:1 on a:2 at (11000, 10000), not joined
    const s = new EditorStore(doc, { newId: () => 'q', checkInvariants: true });
    expect(s.touchUnder({ x: 11050, y: 10000 }, R)).toBe(true);
    expect(s.touchUnder({ x: 9000, y: 10000 }, R)).toBe(false);
    expect(s.junctionAt({ x: 11000, y: 10000 })).toBe(true);
    expect(s.touchUnder({ x: 11000, y: 10000 }, R)).toBe(false);
  });
});

describe('editor store: select all and the context target (ADR-048)', () => {
  const R = { pin: 100, wire: 80, part: 100, text: 0 };
  let n = 0;
  const store = new EditorStore(newDocument(), { newId: () => `c${++n}`, checkInvariants: true });
  const click = (p: Point) => {
    store.pointerDown(p, R);
    store.pointerUp();
  };
  const place = (symbol: string, p: Point) => {
    store.setTool({ kind: 'place', symbol, rotation: 0, mirror: false });
    click(p);
    store.key('escape');
  };
  const part = (d: string) => store.getState().doc.parts.find((p) => p.designator === d)!;
  const item = (d: string) => ({ kind: 'part' as const, id: part(d).id });

  it('Mod+A is «select all»; not with Shift, not in a field', () => {
    expect(keyAction(key('KeyA', { metaKey: true }), true)).toBe('select-all');
    expect(keyAction(key('KeyA', { ctrlKey: true }), false)).toBe('select-all');
    expect(keyAction(key('KeyA', { metaKey: true, shiftKey: true }), true)).toBeNull();
    expect(keyAction(key('KeyA'), true)).toBeNull();
    const field = { tagName: 'INPUT', type: 'text' };
    expect(keyAction(key('KeyA', { metaKey: true, target: field }), true)).toBeNull();
  });

  it('selects every part, wire and text block and the visible parts list; tool «Выбор»', () => {
    place('resistor', { x: 5000, y: 5000 });
    place('resistor', { x: 12000, y: 5000 });
    store.setTool({ kind: 'wire' });
    click({ x: 4000, y: 9000 });
    click({ x: 9000, y: 9000 });
    store.key('escape');
    store.setTool({ kind: 'text' });
    click({ x: 4000, y: 11000 });
    store.key('escape');
    store.key('escape');
    const d = store.getState().doc;
    expect(d.parts).toHaveLength(2);
    expect(d.wires).toHaveLength(1);
    expect(d.texts).toHaveLength(1);
    expect(store.getState().selection).toEqual([]);

    store.setTool({ kind: 'wire' });
    store.key('select-all');
    const s = store.getState();
    expect(s.tool).toEqual({ kind: 'select' });
    expect(s.selection).toEqual([
      ...d.parts.map((p) => ({ kind: 'part', id: p.id })),
      ...d.wires.map((w) => ({ kind: 'wire', id: w.id })),
      ...d.texts.map((t) => ({ kind: 'text', id: t.id })),
      ...(d.bom.visible ? [{ kind: 'bom', id: 'bom' }] : []),
    ]);
    store.key('escape');
    expect(store.getState().selection).toEqual([]);
  });

  it('does nothing while a wire is drawn', () => {
    store.setTool({ kind: 'wire' });
    click({ x: 15000, y: 11000 });
    expect(store.getState().wire).not.toBeNull();
    store.key('select-all');
    expect(store.getState().selection).toEqual([]);
    expect(store.getState().wire).not.toBeNull();
    store.key('escape');
    store.key('escape');
  });

  it('the context target selects the object under the pointer and keeps a group', () => {
    const r1 = { x: part('R1').x, y: part('R1').y };
    const r2 = { x: part('R2').x, y: part('R2').y };
    const rev = store.getState().revision;
    expect(store.contextTarget(r1, R)).toBe(true);
    expect(store.getState().selection).toEqual([item('R1')]);
    // Another object: the selection moves to it.
    expect(store.contextTarget(r2, R)).toBe(true);
    expect(store.getState().selection).toEqual([item('R2')]);
    // An object of a group: the group stays.
    store.select([item('R1'), item('R2')]);
    expect(store.contextTarget(r1, R)).toBe(true);
    expect(store.getState().selection).toEqual([item('R1'), item('R2')]);
    // Empty sheet: nothing under the pointer, the selection is untouched.
    expect(store.contextTarget({ x: 17000, y: 2000 }, R)).toBe(false);
    expect(store.getState().selection).toEqual([item('R1'), item('R2')]);
    // No drag starts and nothing is recorded.
    expect(store.getState().dragging).toBe(false);
    expect(store.getState().revision).toBe(rev);
  });
});

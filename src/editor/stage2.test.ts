import { describe, expect, it } from 'vitest';
import { netFinder, netsOf, wireKey } from '../model/connectivity.ts';
import type { Doc } from '../model/document.ts';
import { pinPosition, symbolOf, wirePoints } from '../model/geometry.ts';
import { freeEnds, touches } from '../model/warnings.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import type { Point } from '../units/index.ts';
import { exportWarnings, hasWarnings } from './export-warnings.ts';
import { keyAction, type KeyInput } from './keys.ts';
import { updateText } from '../commands/sheet.ts';
import { EditorStore } from './store.ts';

const fonts = loadTestFonts();
const R = { pin: 100, wire: 80, part: 30, text: 0 };

function setup(doc: Doc = circuitDoc()) {
  let n = 0;
  const store = new EditorStore(doc, { newId: () => `id${++n}`, checkInvariants: true, fonts });
  const down = (p: Point, shift = false) => store.pointerDown(p, R, { shift });
  const click = (p: Point, shift = false) => {
    down(p, shift);
    store.pointerUp();
  };
  const drag = (from: Point, to: Point) => {
    down(from);
    store.pointerMove({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, R);
    store.pointerMove(to, R);
    store.pointerUp();
  };
  const st = () => store.getState();
  return { store, click, drag, down, st };
}

const key = (code: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  code,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  target: null,
  ...mods,
});

describe('keys, stage 2 (ACCEPTANCE: «Windows»)', () => {
  it('Mod+C / V / D and J by physical key; Mod = Ctrl off macOS, ⌘ on it', () => {
    for (const [code, action] of [
      ['KeyC', 'copy'],
      ['KeyV', 'paste'],
      ['KeyD', 'duplicate'],
    ] as const) {
      expect(keyAction(key(code, { ctrlKey: true }), false)).toBe(action);
      expect(keyAction(key(code, { metaKey: true }), true)).toBe(action);
      // The other platform's modifier does nothing; without a modifier C, V, D are not shortcuts.
      expect(keyAction(key(code, { metaKey: true }), false)).toBeNull();
      expect(keyAction(key(code, { ctrlKey: true }), true)).toBeNull();
      expect(keyAction(key(code), false)).toBeNull();
    }
    // Russian layout: key is "о", code is still KeyJ.
    expect(keyAction({ ...key('KeyJ'), key: 'о' } as KeyInput, true)).toBe('junction');
    expect(keyAction(key('KeyY', { ctrlKey: true }), false)).toBe('redo');
    expect(keyAction(key('KeyZ', { ctrlKey: true, shiftKey: true }), false)).toBe('redo');
    expect(
      keyAction(key('KeyC', { ctrlKey: true, target: { tagName: 'TEXTAREA' } }), false),
    ).toBeNull();
  });
});

describe('wires by pointer', () => {
  it('wire tool: an end clicked on a wire makes a T-branch in one history step', () => {
    const { store, click, st } = setup();
    const before = st().revision;
    store.key('wire');
    click({ x: 9000, y: 13000 }); // free start below the bottom wire (y = 11000)
    click({ x: 9000, y: 11000 }); // on wire w3
    const doc = st().doc;
    expect(st().revision).toBe(before + 1);
    expect(doc.nodes).toHaveLength(1);
    expect(doc.nodes[0]!.at).toEqual({ x: 9000, y: 11000 });
    expect(doc.wires).toHaveLength(6);
    expect(freeEnds(doc)).toEqual([{ x: 9000, y: 13000 }]);
    store.undo();
    expect(st().doc.wires).toHaveLength(4);
    expect(st().doc.nodes).toHaveLength(0);
  });

  it('wire tool: a wire can start on a wire; in the select tool a click on a wire selects it', () => {
    const { store, click, st } = setup();
    click({ x: 9000, y: 11000 });
    expect(st().selection).toEqual([{ kind: 'wire', id: 'w3' }]);
    expect(st().wire).toBeNull();
    store.key('wire');
    click({ x: 9000, y: 11000 });
    expect(st().wire?.start).toEqual({ kind: 'wire', wire: 'w3', at: { x: 9000, y: 11000 } });
    // Esc with nothing drawn drops the draft and splits nothing.
    store.key('escape');
    expect(st().doc.wires).toHaveLength(4);
    expect(st().revision).toBe(0);
  });

  it('a wire starts from a node and from a free end in the select tool; ending on a free end joins the wires', () => {
    const { store, click, st } = setup();
    store.key('wire');
    click({ x: 9000, y: 13000 });
    click({ x: 9000, y: 11000 });
    store.key('escape');
    store.key('escape');
    expect(st().tool.kind).toBe('select');
    click({ x: 9000, y: 11000 }); // the node
    expect(st().wire?.start.kind).toBe('node');
    // Up first: a first segment along the bus would merge into it (ADR-029).
    click({ x: 9000, y: 9000 });
    click({ x: 12000, y: 9000 });
    click({ x: 12000, y: 9000 }); // second click on the same point: a free end
    expect(st().doc.nodes).toHaveLength(1);
    expect(freeEnds(st().doc)).toHaveLength(2);
    const wires = st().doc.wires.length;
    click({ x: 9000, y: 13000 }); // start on a free end
    click({ x: 12000, y: 13000 });
    click({ x: 12000, y: 9000 }); // end on the other free end
    expect(freeEnds(st().doc)).toEqual([]);
    // Two free-ended wires and the new one merged into one loop branch.
    expect(st().doc.wires.length).toBe(wires - 1);
  });

  it('the node tool (J) joins a crossing; a click where nothing meets is refused with a message', () => {
    const { store, click, st } = setup();
    store.key('wire');
    click({ x: 9000, y: 12000 });
    click({ x: 9000, y: 9000 });
    click({ x: 9000, y: 9000 });
    const net = netFinder(st().doc);
    const cross = st().doc.wires.at(-1)!.id;
    expect(net(wireKey(cross))).not.toBe(net(wireKey('w3')));
    expect(touches(st().doc)).toEqual([]);
    store.key('junction');
    expect(st().tool.kind).toBe('junction');
    click({ x: 12000, y: 12000 });
    expect(st().message?.code).toBe('nothing-to-join');
    click({ x: 9040, y: 11030 });
    expect(st().message).toBeNull();
    const joined = netFinder(st().doc);
    expect(joined(wireKey(cross))).toBe(joined(wireKey('w3')));
    expect(st().doc.nodes).toHaveLength(1);
  });
});

describe('selection', () => {
  it('click, Shift+click adds and removes, a click on empty space clears', () => {
    const { click, st } = setup();
    click({ x: 15000, y: 7500 });
    expect(st().selection).toEqual([{ kind: 'part', id: 'hl1' }]);
    click({ x: 10000, y: 4900 }, true);
    expect(st().selection).toEqual([
      { kind: 'part', id: 'hl1' },
      { kind: 'part', id: 'sa1' },
    ]);
    click({ x: 15000, y: 7500 }, true);
    expect(st().selection).toEqual([{ kind: 'part', id: 'sa1' }]);
    click({ x: 19000, y: 2000 });
    expect(st().selection).toEqual([]);
    expect(st().revision).toBe(0);
  });

  it('a rubber band selects what lies wholly inside it; Shift adds to the selection', () => {
    const { store, drag, click, st } = setup();
    drag({ x: 8500, y: 3500 }, { x: 17000, y: 9000 });
    expect(st().marquee).toBeNull();
    expect(st().selection).toEqual([
      { kind: 'part', id: 'sa1' },
      { kind: 'part', id: 'hl1' },
      { kind: 'wire', id: 'w2' },
    ]);
    click({ x: 5000, y: 7500 }, true);
    expect(st().selection).toHaveLength(4);
    // Esc during the drag drops the band and keeps the selection.
    store.pointerDown({ x: 100, y: 100 }, R, { shift: true });
    store.pointerMove({ x: 20000, y: 14000 }, R);
    expect(st().marquee).not.toBeNull();
    store.key('escape');
    expect(st().marquee).toBeNull();
    expect(st().selection).toHaveLength(4);
  });

  it('dragging one of the selected parts moves the group in one step and keeps the nets', () => {
    const { drag, st, store } = setup();
    const nets = netsOf(st().doc);
    drag({ x: 8500, y: 3500 }, { x: 17000, y: 9000 });
    drag({ x: 15000, y: 7500 }, { x: 15500, y: 8250 });
    expect(st().revision).toBe(1);
    const doc = st().doc;
    expect(doc.parts.find((p) => p.id === 'hl1')).toMatchObject({ x: 15500, y: 8250 });
    expect(doc.parts.find((p) => p.id === 'sa1')).toMatchObject({ x: 10500, y: 5750 });
    expect(netsOf(doc)).toEqual(nets);
    store.undo();
    expect(JSON.stringify(st().doc)).toBe(JSON.stringify(circuitDoc()));
  });

  it('Delete removes the whole selection in one step', () => {
    const { drag, st, store } = setup();
    drag({ x: 8500, y: 3500 }, { x: 17000, y: 9000 });
    store.key('delete');
    expect(st().revision).toBe(1);
    expect(st().doc.parts.map((p) => p.id)).toEqual(['gb1', 'gnd1']);
    expect(st().selection).toEqual([]);
  });
});

describe('copy, paste, duplicate', () => {
  it('Mod+D duplicates the group 5 mm away, selects the copy and renumbers', () => {
    const { drag, st, store } = setup();
    drag({ x: 8500, y: 3500 }, { x: 17000, y: 9000 });
    store.key('duplicate');
    const doc = st().doc;
    expect(st().revision).toBe(1);
    expect(doc.parts.map((p) => p.designator)).toEqual(['GB1', 'SA1', 'HL1', null, 'SA2', 'HL2']);
    expect(doc.parts.at(-1)).toMatchObject({ x: 15500, y: 8000 });
    expect(st().selection).toHaveLength(3);
    expect(st().selection.every((s) => !['sa1', 'hl1', 'w2'].includes(s.id))).toBe(true);
    store.undo();
    expect(st().doc.parts).toHaveLength(4);
  });

  it('Mod+C then Mod+V twice: each paste one step further; nothing to paste before a copy', () => {
    const { click, st, store } = setup();
    store.key('paste');
    expect(st().revision).toBe(0);
    expect(st().canPaste).toBe(false);
    click({ x: 15000, y: 7500 });
    store.key('copy');
    expect(st().canPaste).toBe(true);
    store.key('paste');
    store.key('paste');
    const lamps = st().doc.parts.filter((p) => p.symbol === 'lamp');
    expect(lamps.map((p) => [p.designator, p.x, p.y])).toEqual([
      ['HL1', 15000, 7500],
      ['HL2', 15500, 8000],
      ['HL3', 16000, 8500],
    ]);
    expect(st().revision).toBe(2);
  });
});

describe('labels, text blocks, the parts list', () => {
  it('a label is dragged by itself: the part stays, the offset is stored in the part frame', () => {
    const { store, st } = setup();
    const label = store.layout(st().doc)!.labels.find((l) => l.part === 'hl1')!;
    const grab = { x: (label.box.x0 + label.box.x1) / 2, y: (label.box.y0 + label.box.y1) / 2 };
    store.pointerDown(grab, R);
    store.pointerMove({ x: grab.x + 400, y: grab.y - 160 }, R);
    store.pointerUp();
    const part = st().doc.parts.find((p) => p.id === 'hl1')!;
    expect(part).toMatchObject({ x: 15000, y: 7500 });
    expect(part.labels.designator).toEqual({ x: 400, y: -150 });
    expect(st().revision).toBe(1);
    // A click on the label without moving is not a history step.
    store.pointerDown({ x: grab.x + 400, y: grab.y - 150 }, R);
    store.pointerUp();
    expect(st().revision).toBe(1);
  });

  it('the text tool puts a block with the default question; it is moved and resized by the mouse', () => {
    const { store, click, drag, st } = setup();
    store.setTool({ kind: 'text' });
    click({ x: 1000, y: 12000 });
    expect(st().tool.kind).toBe('select');
    const [t] = st().doc.texts;
    expect(t).toMatchObject({
      x: 1000,
      y: 12000,
      w: 6000,
      h: 1500,
      text: 'Как работает эта схема?',
    });
    expect(st().selection).toEqual([{ kind: 'text', id: t!.id }]);
    drag({ x: 7000, y: 13500 }, { x: 5000, y: 13000 }); // the corner handle
    expect(st().doc.texts[0]).toMatchObject({ x: 1000, y: 12000, w: 4000, h: 1000 });
    drag({ x: 2000, y: 12500 }, { x: 2500, y: 12250 }); // the block itself
    expect(st().doc.texts[0]).toMatchObject({ x: 1500, y: 11750, w: 4000, h: 1000 });
    // The handle never makes the block smaller than 5 mm.
    drag({ x: 5500, y: 12750 }, { x: 0, y: 0 });
    expect(st().doc.texts[0]).toMatchObject({ w: 500, h: 500 });
    expect(store.layout(st().doc)!.overflowing).toEqual([t!.id]);
  });

  // Owner, 2026-11-23: a text block dragged once, then never. Typed text runs below the 15 mm
  // frame, and only the frame was grabbable; its line and the selection outline were not either.
  it('a text block is grabbed on lines below its frame and on the frame line itself', () => {
    const { store, click, drag, st } = setup();
    store.setTool({ kind: 'text' });
    click({ x: 1000, y: 12000 });
    const id = st().doc.texts[0]!.id;
    store.run(updateText(id, { text: 'Первая строка\nвторая\nтретья\nчетвёртая\nпятая' }));
    const t = () => st().doc.texts[0]!;
    const below = store.layout(st().doc)!.texts.find((b) => b.id === id)!.box.y1;
    expect(below).toBeGreaterThan(t().y + t().h + 500);
    click({ x: 15000, y: 13500 }); // empty space: nothing selected
    drag({ x: 2000, y: below - 200 }, { x: 2500, y: below + 300 }); // the last line, under the frame
    expect(t()).toMatchObject({ x: 1500, y: 12500 });
    const pad = { ...R, text: 60 };
    store.pointerDown({ x: 3000, y: t().y - 50 }, pad); // just over the top line of the frame
    store.pointerMove({ x: 3000, y: t().y + 450 }, pad);
    store.pointerUp();
    expect(t()).toMatchObject({ x: 1500, y: 13000 });
  });

  // Owner, 2026-11-23: the pointer turns into a hand where a drag would move something.
  it('the pointer is a hand over what drags, an arrow on the resize handle, a crosshair elsewhere', () => {
    const { store, click, down, st } = setup();
    const at = (p: Point) => {
      store.pointerMove(p, R);
      return store.cursorAt(p, R);
    };
    expect(at({ x: 19000, y: 13000 })).toBeNull(); // empty sheet: a rubber band starts here
    expect(at({ x: 15000, y: 7500 })).toBe('grab'); // the lamp
    const lamp = st().doc.parts.find((p) => p.x === 15000 && p.y === 7500)!;
    const pin = pinPosition(st().doc, lamp, symbolOf(st().doc, lamp).pins[0]!.id);
    expect(at(pin)).toBeNull(); // a pin starts a wire
    expect(st().hover).not.toBeNull();
    store.setTool({ kind: 'text' });
    click({ x: 1000, y: 12000 });
    const id = st().doc.texts[0]!.id;
    store.run(updateText(id, { text: 'Первая строка\nвторая\nтретья\nчетвёртая\nпятая' }));
    const below = store.layout(st().doc)!.texts.find((b) => b.id === id)!.box.y1;
    expect(at({ x: 2000, y: below - 200 })).toBe('grab'); // a line under the frame
    expect(at({ x: 7000, y: 13500 })).toBe('resize'); // the corner handle of the selected block
    down({ x: 2000, y: 12500 });
    expect(at({ x: 2500, y: 13000 })).toBe('grabbing');
    store.pointerUp();
    store.setTool({ kind: 'wire' });
    expect(at({ x: 15000, y: 7500 })).toBeNull();
  });

  it('export warnings: content over the margin, off the sheet, overflowing text', () => {
    const { store, drag, st } = setup();
    const warnings = () => exportWarnings(st().doc, store.layout(st().doc)!);
    expect(hasWarnings(warnings())).toBe(false);
    drag({ x: 15000, y: 7500 }, { x: 19500, y: 7500 }); // the lamp over the right margin
    expect(warnings().offMargin.length).toBeGreaterThan(0);
    expect(warnings().offPage).toEqual([]);
    drag({ x: 19500, y: 7500 }, { x: 20750, y: 7500 });
    expect(warnings().offPage.length).toBeGreaterThan(0);
    expect(hasWarnings(warnings())).toBe(true);
  });

  it('rotating works for one selected part only; wires of a moved group stay orthogonal', () => {
    const { store, drag, click, st } = setup();
    drag({ x: 8500, y: 3500 }, { x: 17000, y: 9000 });
    store.key('rotate');
    expect(st().revision).toBe(0);
    click({ x: 15000, y: 7500 });
    store.key('rotate');
    expect(st().revision).toBe(1);
    for (const w of st().doc.wires) {
      const pts = wirePoints(st().doc, w);
      pts.forEach((p, i) => {
        const q = pts[i - 1];
        if (q) expect(p.x === q.x || p.y === q.y).toBe(true);
      });
    }
  });
});

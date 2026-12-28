import { describe, expect, it } from 'vitest';
import { getSymbol } from '../catalog/index.ts';
import { exportWarnings } from '../editor/export-warnings.ts';
import { isTextInput, keyAction } from '../editor/keys.ts';
import { EditorStore } from '../editor/store.ts';
import { copySelection, pasteClip } from '../model/clipboard.ts';
import { netFinder, wireKey } from '../model/connectivity.ts';
import { newDocument, PLAIN_TEXT, type Doc } from '../model/document.ts';
import { checkInvariants } from '../model/invariants.ts';
import { layoutDocument } from '../scene/document-scene.ts';
import { circuitDoc } from '../test-support/fixtures.ts';
import { loadTestFonts } from '../test-support/fonts.ts';
import { addPart, addWire, CommandError, setValue } from './commands.ts';
import { moveSelection } from './group.ts';
import { addBomRow, addText, setBom, setFontSizes, setSubtitle, setTitle } from './sheet.ts';
import { singlePagePdf } from '../render-pdf/index.ts';
import { inspectPdf } from '../test-support/pdf-inspect.ts';
import { History } from './history.ts';
import { connectWire, placeJunction } from './wires.ts';

/** Defects found by the independent review of stage 2; each test failed before its fix. */

function ids(prefix = 'x'): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}
const free = (x: number, y: number) => ({ kind: 'free' as const, at: { x, y } });
const on = (wire: string, x: number, y: number) => ({ kind: 'wire' as const, wire, at: { x, y } });
const at = (x: number, y: number) => ({ x, y, rotation: 0 as const, mirror: false });
const sameNet = (doc: Doc, a: string, b: string): boolean => {
  const net = netFinder(doc);
  return net(wireKey(a)) === net(wireKey(b));
};

describe('a wire end joins only the wire it was dropped on', () => {
  it('ending on W where W crosses X does not connect X', () => {
    let doc = newDocument();
    doc = addWire({ id: 'w', a: free(0, 1000), b: free(6000, 1000), bends: [] })(doc);
    doc = addWire({ id: 'x', a: free(4000, 0), b: free(4000, 2000), bends: [] })(doc);
    // From the middle of W, around, back onto W exactly at the crossing with X.
    doc = connectWire(
      {
        id: 'u',
        a: on('w', 1000, 1000),
        b: on('w', 4000, 1000),
        bends: [
          { x: 1000, y: 3000 },
          { x: 4000, y: 3000 },
        ],
      },
      ids(),
    )(doc);
    expect(checkInvariants(doc)).toEqual([]);
    expect(doc.wires.find((w) => w.id === 'x')!.bends).toEqual([]);
    expect(sameNet(doc, 'x', 'u')).toBe(false);
    expect(doc.wires.some((w) => w.id === 'x' && w.a.kind === 'free' && w.b.kind === 'free')).toBe(
      true,
    );
  });

  it('an end dropped on the free end of A, which lies on the path of B, joins A — not B', () => {
    let doc = newDocument();
    doc = addWire({ id: 'b', a: free(0, 1000), b: free(6000, 1000), bends: [] })(doc);
    doc = addWire({ id: 'a', a: free(3000, 3000), b: free(3000, 1000), bends: [] })(doc);
    doc = connectWire({ id: 'u', a: free(3000, 0), b: on('a', 3000, 1000), bends: [] }, ids())(doc);
    expect(checkInvariants(doc)).toEqual([]);
    // A and the new wire became one wire; B is still a separate net that A only touches.
    const net = netFinder(doc);
    const merged = doc.wires.find((w) => w.id !== 'b')!;
    expect(doc.wires).toHaveLength(2);
    expect(net(wireKey(merged.id))).not.toBe(net(wireKey('b')));
  });

  it('from the middle of a wire to the free end b of the same wire: accepted', () => {
    let doc = newDocument();
    doc = addWire({ id: 'w', a: free(0, 1000), b: free(6000, 1000), bends: [] })(doc);
    const loop = {
      id: 'u',
      a: on('w', 2000, 1000),
      b: on('w', 6000, 1000),
      bends: [
        { x: 2000, y: 3000 },
        { x: 6000, y: 3000 },
      ],
    };
    const next = connectWire(loop, ids())(doc);
    expect(checkInvariants(next)).toEqual([]);
    expect(next.nodes).toHaveLength(1);
    // And the other way round, and to end a.
    expect(() =>
      connectWire({ ...loop, a: loop.b, b: loop.a, bends: [...loop.bends].reverse() }, ids())(doc),
    ).not.toThrow();
    expect(() =>
      connectWire(
        {
          id: 'u',
          a: on('w', 2000, 1000),
          b: on('w', 0, 1000),
          bends: [
            { x: 2000, y: 3000 },
            { x: 0, y: 3000 },
          ],
        },
        ids(),
      )(doc),
    ).not.toThrow();
  });
});

describe('no empty history steps', () => {
  it('a wire held by two pins: the group move changes nothing, a click records nothing', () => {
    const doc = circuitDoc();
    expect(moveSelection([{ kind: 'wire', id: 'w2' }], 500, 250)(doc)).toBe(doc);
    const store = new EditorStore(doc, { checkInvariants: true });
    const R = { pin: 100, wire: 80, part: 30, text: 0 };
    store.pointerDown({ x: 12000, y: 5000 }, R);
    store.pointerUp();
    expect(store.getState().selection).toEqual([{ kind: 'wire', id: 'w2' }]);
    expect(store.getState().revision).toBe(0);
    expect(store.getState().canUndo).toBe(false);
  });

  it('dragging a wire held by two pins moves the grabbed segment as one step (ADR-019)', () => {
    const store = new EditorStore(circuitDoc(), { checkInvariants: true });
    const R = { pin: 100, wire: 80, part: 30, text: 0 };
    store.pointerDown({ x: 12000, y: 5000 }, R);
    store.pointerMove({ x: 12500, y: 5500 }, R);
    store.pointerMove({ x: 12500, y: 6000 }, R);
    store.pointerUp();
    expect(store.getState().selection).toEqual([{ kind: 'wire', id: 'w2' }]);
    expect(store.getState().revision).toBe(1);
    const w2 = store.getState().doc.wires.find((w) => w.id === 'w2');
    expect(w2?.bends.length).toBeGreaterThan(0);
    store.undo();
    expect(store.getState().canUndo).toBe(false);
  });

  it('the node tool on one pin alone is refused', () => {
    const doc = addPart(getSymbol('resistor'), at(2000, 2000), 'a')(newDocument());
    expect(() => placeJunction({ x: 3000, y: 2000 }, ids())(doc)).toThrow(CommandError);
  });
});

describe('keys after a click on a checkbox or a radio button (Chromium keeps the focus there)', () => {
  const key = (code: string, target: unknown, mods = {}) => ({
    code,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target,
    ...mods,
  });
  it('checkboxes, radio buttons and buttons are not text fields', () => {
    for (const type of ['checkbox', 'radio', 'button', 'range']) {
      const el = { tagName: 'INPUT', type };
      expect(isTextInput(el), type).toBe(false);
      expect(keyAction(key('KeyW', el), false)).toBe('wire');
      expect(keyAction(key('Escape', el), true)).toBe('escape');
      expect(keyAction(key('KeyZ', el, { ctrlKey: true }), false)).toBe('undo');
    }
    for (const type of ['text', 'number', 'search', undefined]) {
      expect(isTextInput({ tagName: 'INPUT', type }), String(type)).toBe(true);
    }
    expect(isTextInput({ tagName: 'SELECT' })).toBe(true);
  });
});

describe('small things', () => {
  it('a value of spaces only is stored as empty', () => {
    const doc = setValue('gb1', '   ')(circuitDoc());
    expect(doc.parts.find((p) => p.id === 'gb1')!.value).toBe('');
    expect(setValue('gb1', ' 9 В')(doc).parts.find((p) => p.id === 'gb1')!.value).toBe(' 9 В');
  });

  it('pasting R1, R2 where only R1 is taken keeps R2 and renumbers R1 to R3', () => {
    const r = getSymbol('resistor');
    let src = newDocument();
    for (const id of ['a', 'b']) src = addPart(r, at(1000, 1000), id)(src);
    const clip = copySelection(src, [
      { kind: 'part', id: 'a' },
      { kind: 'part', id: 'b' },
    ]);
    const target = addPart(r, at(5000, 5000), 't')(newDocument());
    const pasted = pasteClip(target, clip, { x: 0, y: 0 }, ids()).doc;
    expect(pasted.parts.map((p) => p.designator)).toEqual(['R1', 'R3', 'R2']);
    expect(checkInvariants(pasted)).toEqual([]);
  });

  it('export warns when a long title runs below the bottom margin', () => {
    const fonts = loadTestFonts();
    const warn = (doc: Doc) => exportWarnings(doc, layoutDocument(doc, fonts));
    expect(warn(newDocument()).offMargin).toEqual([]);
    const long = setFontSizes({ textSize: 800 })(
      setTitle('Очень длинный заголовок '.repeat(30))(newDocument()),
    );
    expect(warn(long).offMargin.length + warn(long).offPage.length).toBeGreaterThan(0);
  });
});

describe('empty and cleared fields', () => {
  const fonts = loadTestFonts();
  const pdfTexts = async (doc: Doc): Promise<string[]> => {
    const scene = layoutDocument(doc, fonts).scene;
    const [page] = await inspectPdf(await singlePagePdf(scene, fonts, { title: doc.title }));
    return page!.texts.map((t) => t.str).filter((t) => t !== '');
  };

  it('an empty text block, a blank line between paragraphs and empty list rows export cleanly', async () => {
    let doc = setBom({ visible: true })(newDocument());
    doc = addText({ id: 'e', x: 1000, y: 3000, w: 4000, h: 1500, text: '', ...PLAIN_TEXT })(doc);
    doc = addText({
      id: 'p',
      x: 8000,
      y: 3000,
      w: 6000,
      h: 3000,
      text: 'Первый\n\nВторой',
      ...PLAIN_TEXT,
    })(doc);
    doc = addBomRow({ id: 'r1', name: '', value: '' })(doc);
    doc = addBomRow({ id: 'r2', name: '  ', value: '5 шт.' })(doc);
    doc = addBomRow({ id: 'r3', name: 'Плата', value: '' })(doc);
    const layout = layoutDocument(doc, fonts);
    expect(layout.overflowing).toEqual([]);
    const texts = await pdfTexts(doc);
    expect(texts).toEqual([
      'Без названия',
      'Первый',
      'Второй',
      'Компоненты и номиналы',
      '5 шт.',
      'Плата',
    ]);
    // The blank line keeps its height: the second paragraph sits two line pitches lower.
    const ys = layout.scene.items.flatMap((p) =>
      p.kind === 'text' && ['Первый', 'Второй'].includes(p.line.text) ? [p.origin.y] : [],
    );
    expect(ys[1]! - ys[0]!).toBeCloseTo(2 * 1.3 * 350, 6);
    // The empty row takes no space: the list is the heading plus two rows.
    expect(layout.bom!.y1 - layout.bom!.y0).toBeCloseTo(3 * 1.3 * 350, 6);
  });

  it('a title or subtitle retyped the same (or with spaces around) is not a history step', () => {
    const h = new History(newDocument());
    h.run(setTitle('  Без названия '));
    h.run(setSubtitle('   '));
    expect(h.canUndo).toBe(false);
    h.run(setSubtitle(' Занятие 1 '));
    expect(h.doc.subtitle).toBe('Занятие 1');
    expect(h.canUndo).toBe(true);
  });
});

describe('a command that changes nothing', () => {
  it('is not a history step even when it returns an equal copy of the document', () => {
    const h = new History(circuitDoc());
    const before = h.doc;
    h.run(setValue('hl1', '   ')); // the lamp has no value: spaces are still no value
    h.run(setValue('gb1', '4,5 В')); // retyped as it was
    expect(h.doc).toBe(before);
    expect(h.canUndo).toBe(false);
    const store = new EditorStore(circuitDoc(), { checkInvariants: true });
    expect(store.run(setValue('gb1', '4,5 В'))).toBe(true);
    expect(store.getState().revision).toBe(0);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('a wire back to where it started', () => {
  it('pin → same pin and node → same node are refused, as at stage 1', () => {
    const doc = circuitDoc();
    const pin = { kind: 'pin' as const, part: 'hl1', pin: '1' };
    const square = [
      { x: 14000, y: 9000 },
      { x: 13000, y: 9000 },
      { x: 13000, y: 7500 },
    ];
    expect(() => connectWire({ id: 'u', a: pin, b: pin, bends: square }, ids())(doc)).toThrow(
      CommandError,
    );
    // The same through a point of a wire that resolves to one node.
    const t = connectWire(
      { id: 't', a: free(9000, 13000), b: on('w3', 9000, 11000), bends: [] },
      ids('n'),
    )(doc);
    const node = { kind: 'node' as const, node: t.nodes[0]!.id };
    expect(() =>
      connectWire(
        {
          id: 'u',
          a: node,
          b: node,
          bends: [
            { x: 9000, y: 12000 },
            { x: 8000, y: 12000 },
            { x: 8000, y: 11000 },
          ],
        },
        ids('m'),
      )(t),
    ).toThrow(CommandError);
  });
});

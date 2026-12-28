import { nanoid } from 'nanoid';
import { touches } from '../model/warnings.ts';
import { conductorsAt } from '../model/topology.ts';
import { elementsLike, getElementSet, getSymbol } from '../catalog/index.ts';
import {
  addPackage,
  addPart,
  CommandError,
  mirroredPlacement,
  mirrorPart,
  rotatedPlacement,
  rotatePart,
  type Command,
} from '../commands/commands.ts';
import { clipAtScale, deleteSelection, moveSelection } from '../commands/group.ts';
import { attachWireEnd, moveSegment, moveWireEnd } from '../commands/segment.ts';
import { History } from '../commands/history.ts';
import { addText, MIN_TEXT_SIZE, setBom, setLabelOffset, updateText } from '../commands/sheet.ts';
import {
  connectWire,
  placeJunction,
  removeJunction,
  type Junction,
  type WireTarget,
} from '../commands/wires.ts';
import { copySelection, isEmptyClip, pasteClip, type Clip } from '../model/clipboard.ts';
import { DOC_STRINGS } from '../model/doc-strings.ts';
import { PLAIN_TEXT, type Doc, type Part } from '../model/document.ts';
import { boundsOf, partTransform, samePoint, type Box } from '../model/geometry.ts';
import { checkInvariants } from '../model/invariants.ts';
import { mergeOverlaps } from '../model/overlap.ts';
import {
  BOM_ITEM,
  isSelected,
  toggleItem,
  validSelection,
  type SelItem,
  type Selection,
} from '../model/selection.ts';
import { layoutDocument, type DocumentLayout } from '../scene/document-scene.ts';
import type { FontSet } from '../text/index.ts';
import { applyLinear, invert, type Point, type QuarterTurn } from '../units/index.ts';
import { inBox, itemAt, itemsInside, segmentAt, snapAt, type SnapHit } from './hit-test.ts';
import type { KeyAction } from './keys.ts';
import { GRID_STEP, snap } from './viewport.ts';
import { setPlacements } from './element-set.ts';
import { previewPath } from './wire-tool.ts';

export type Tool =
  | { readonly kind: 'select' }
  | {
      readonly kind: 'place';
      readonly symbol: string;
      readonly rotation: QuarterTurn;
      readonly mirror: boolean;
      /** A set of elements (ADR-041): `symbol` is then its first element. */
      readonly set?: string;
    }
  | { readonly kind: 'wire' }
  | { readonly kind: 'junction' }
  | { readonly kind: 'text' };

/** A wire being drawn: where it starts and the points fixed by clicks so far (first = start). */
export interface WireDraft {
  readonly start: WireTarget;
  readonly points: readonly Point[];
}

/** Paste and duplicate put the copy 5 mm down and to the right of the original. */
export const PASTE_STEP = 500;
/** Arrow keys: the direction of one grid step (ADR-033). */
const NUDGE = {
  'nudge-left': [-1, 0],
  'nudge-right': [1, 0],
  'nudge-up': [0, -1],
  'nudge-down': [0, 1],
} as const;

/** Labels are dragged in steps of 0.5 mm: finer than the grid, still integer. */
const LABEL_STEP = 50;

/**
 * A drag in progress. Every move is computed from the document at pointer-down, so the result
 * does not depend on the mouse path (the re-routing rule of SPEC §2.4 does).
 */
type Drag =
  | {
      readonly kind: 'move';
      readonly startDoc: Doc;
      readonly grab: Point;
      readonly sel: Selection;
      /** The object under the pointer: a click without a move leaves only it selected. */
      readonly item: SelItem;
    }
  | {
      /** One segment of a single selected wire, dragged across its axis (ADR-019). */
      readonly kind: 'segment';
      readonly startDoc: Doc;
      readonly grab: Point;
      readonly wire: string;
      readonly index: number;
      readonly item: SelItem;
    }
  | {
      /**
       * The free end of a wire, held by the pointer (ADR-020): a move drags the end; a click
       * without a move starts a new wire there, as before.
       */
      readonly kind: 'end';
      readonly startDoc: Doc;
      readonly grab: Point;
      readonly wire: string;
      readonly side: 'a' | 'b';
      readonly from: Point;
      readonly hit: SnapHit;
      /** Set once the end has left its place: a release is then not a click. */
      moved: boolean;
      readonly r: HitRadii;
    }
  | {
      readonly kind: 'label';
      readonly startDoc: Doc;
      readonly grab: Point;
      readonly part: Part;
      readonly which: 'designator' | 'value';
    }
  | {
      readonly kind: 'resize';
      readonly startDoc: Doc;
      readonly grab: Point;
      readonly item: SelItem;
      readonly w: number;
      readonly h: number;
    }
  | { readonly kind: 'marquee'; readonly from: Point; readonly add: boolean };

export interface EditorState {
  /** Document on screen: the committed one, or the drag preview. */
  readonly doc: Doc;
  readonly tool: Tool;
  readonly selection: Selection;
  /** Cursor on the sheet, snapped to the grid (or to the target under it). */
  readonly cursor: Point | null;
  /** What a wire would attach to at the cursor. */
  readonly hover: SnapHit | null;
  readonly wire: WireDraft | null;
  /** Option/Alt is held: the next leg of the wire being drawn is slanted (ADR-024). */
  readonly slant: boolean;
  readonly dragging: boolean;
  /** Rubber-band rectangle while it is being dragged. */
  readonly marquee: Box | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canPaste: boolean;
  /** Why the last action was refused (shown in the status line). */
  readonly message: CommandError | null;
  /** Increments on every change of the committed document (autosave listens to it). */
  readonly revision: number;
}

/** Hit radii, screen px → converted by the caller into sheet units. */
export interface HitRadii {
  readonly pin: number;
  readonly wire: number;
  readonly part: number;
  /** Around a text block's box: its frame line and the selection outline 6 px out grab it. */
  readonly text: number;
}

export interface PointerMods {
  readonly shift?: boolean;
  /** Option/Alt: a slanted wire leg (ADR-024). */
  readonly alt?: boolean;
  /**
   * A finger (ADR-032): a placed part is selected and the tool becomes «Выбор» — one part per
   * tap. The mouse never sets it: its part tool stays on.
   */
  readonly once?: boolean;
}

/** What a pointer-down of the select tool takes. */
type GrabTarget =
  | { readonly kind: 'resize'; readonly item: SelItem; readonly w: number; readonly h: number }
  | { readonly kind: 'label'; readonly part: Part; readonly which: 'designator' | 'value' }
  | { readonly kind: 'item'; readonly item: SelItem };

/** Pointer shapes the canvas shows besides its crosshair. */
export type PointerShape = 'grab' | 'grabbing' | 'resize';

type Listener = () => void;

export class EditorStore {
  private history: History;
  private drag: Drag | null = null;
  /** The last offset a drag preview was computed for. */
  private lastDrag: { drag: Drag; key: string } | null = null;
  private state: EditorState;
  private clip: Clip | null = null;
  private pasteCount = 0;
  private readonly listeners = new Set<Listener>();
  private readonly newId: () => string;
  private readonly checkEachCommand: boolean;
  private readonly fonts: FontSet | undefined;
  private readonly layouts = new WeakMap<Doc, DocumentLayout>();

  constructor(
    doc: Doc,
    opts: { newId?: () => string; checkInvariants?: boolean; fonts?: FontSet } = {},
  ) {
    this.history = new History(doc);
    this.newId = opts.newId ?? (() => nanoid(10));
    this.checkEachCommand = opts.checkInvariants ?? import.meta.env.DEV;
    this.fonts = opts.fonts;
    this.state = {
      doc,
      tool: { kind: 'select' },
      selection: [],
      cursor: null,
      hover: null,
      wire: null,
      slant: false,
      dragging: false,
      marquee: null,
      canUndo: false,
      canRedo: false,
      canPaste: false,
      message: null,
      revision: 0,
    };
  }

  // --- external store (useSyncExternalStore) ---

  readonly subscribe = (l: Listener): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  readonly getState = (): EditorState => this.state;

  get committedDoc(): Doc {
    return this.history.doc;
  }

  /** Laid-out text of a document (label boxes, overflow); null without fonts (unit tests). */
  layout(doc: Doc): DocumentLayout | null {
    if (!this.fonts) return null;
    let l = this.layouts.get(doc);
    if (!l) {
      l = layoutDocument(doc, this.fonts);
      this.layouts.set(doc, l);
    }
    return l;
  }

  private set(patch: Partial<EditorState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  private committed(extra: Partial<EditorState> = {}): void {
    this.set({
      doc: this.history.doc,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      revision: this.state.revision + 1,
      ...extra,
    });
  }

  /** Validate a candidate document: in dev every command result must keep the model invariants. */
  private verify(next: Doc): Doc {
    if (this.checkEachCommand) {
      const errors = checkInvariants(next);
      if (errors.length > 0) {
        console.error('Invariant violation after command:', errors);
        throw new CommandError('bad-value', `Invariant violation: ${errors.join('; ')}`);
      }
    }
    return next;
  }

  /**
   * A step about to enter the history: wires of one net laid over each other merge (ADR-029).
   * A command that changed nothing stays unchanged, so it records no step. A merge that would
   * break an invariant is dropped: the command's own result is kept.
   */
  private settle(next: Doc, before: Doc): Doc {
    if (next === before) return next;
    try {
      return this.verify(mergeOverlaps(next, this.newId));
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
      return next;
    }
  }

  /** Run one command as one history step. Returns false (and sets `message`) when refused. */
  run(cmd: Command, extra: Partial<EditorState> = {}): boolean {
    try {
      const before = this.history.doc;
      const doc = this.history.push(this.settle(this.verify(cmd(before)), before));
      const selection = validSelection(doc, extra.selection ?? this.state.selection);
      const patch = { message: null, ...extra, selection };
      // Nothing changed: no history step, no autosave; a field's preview gives way to the document.
      if (doc === before) this.set({ ...this.shownDoc(), ...patch });
      else this.committed(patch);
      return true;
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
      this.set({ ...this.shownDoc(), message: e });
      return false;
    }
  }

  /** Outside a drag the screen shows the committed document: this drops a field's preview. */
  private shownDoc(): { doc?: Doc } {
    return this.drag ? {} : { doc: this.history.doc };
  }

  /**
   * A properties field being typed in: the sheet shows the command's result at once, with no
   * history step and no autosave; the field commits with `run` on Enter or blur. A refused or
   * null command shows the committed document again.
   */
  preview(cmd: Command | null): void {
    if (this.drag) return;
    let doc = this.history.doc;
    if (cmd) {
      try {
        doc = this.verify(cmd(doc));
      } catch (e) {
        if (!(e instanceof CommandError)) throw e;
      }
    }
    if (doc !== this.state.doc) this.set({ doc });
  }

  /** Replace the whole document (restored draft); history starts over. */
  load(doc: Doc): void {
    this.history = new History(doc);
    this.drag = null;
    this.set({
      doc,
      selection: [],
      wire: null,
      dragging: false,
      marquee: null,
      canUndo: false,
      canRedo: false,
      message: null,
    });
  }

  undo(): void {
    this.cancelTransient();
    if (this.history.undo())
      this.committed({ selection: validSelection(this.history.doc, this.state.selection) });
  }

  redo(): void {
    this.cancelTransient();
    if (this.history.redo())
      this.committed({ selection: validSelection(this.history.doc, this.state.selection) });
  }

  private cancelTransient(): void {
    this.cancelDrag();
    if (this.state.wire) this.set({ wire: null });
  }

  setTool(tool: Tool): void {
    this.cancelTransient();
    this.set({
      tool,
      selection: tool.kind === 'select' ? this.state.selection : [],
      hover: null,
      message: null,
    });
  }

  select(selection: Selection): void {
    this.set({ selection });
  }

  // --- pointer input, in sheet coordinates (hundredths of a mm) ---

  /** Wire segments are snap targets in the wire tool and while a wire is being drawn. */
  private snapsToWires(): boolean {
    return this.state.tool.kind === 'wire' || this.state.wire !== null;
  }

  /** Option/Alt pressed or released (ADR-024): the wire preview follows at once. */
  setSlant(on: boolean): void {
    if (this.state.slant !== on) this.set({ slant: on });
  }

  pointerMove(at: Point, r: HitRadii, mods: PointerMods = {}): void {
    if (mods.alt !== undefined) this.setSlant(mods.alt);
    const d = this.drag;
    if (d) {
      this.dragMove(d, at);
      return;
    }
    const tool = this.state.tool;
    const hover =
      tool.kind === 'place' || tool.kind === 'text'
        ? null
        : snapAt(this.history.doc, at, snap(at), r, this.snapsToWires());
    const cursor = hover ? hover.at : snap(at);
    const old = this.state;
    // Most mouse moves stay on the same grid point: do not wake every subscriber for them.
    const same =
      old.cursor !== null &&
      samePoint(old.cursor, cursor) &&
      JSON.stringify(old.hover?.target) === JSON.stringify(hover?.target);
    if (!same) this.set({ cursor, hover });
  }

  private dragMove(d: Drag, at: Point): void {
    if (d.kind === 'marquee') {
      this.set({ marquee: boundsOf([d.from, at]) });
      return;
    }
    const raw = { x: at.x - d.grab.x, y: at.y - d.grab.y };
    // The preview depends only on the snapped offset: the same offset again is no work.
    const step = snap(raw, d.kind === 'label' ? LABEL_STEP : undefined);
    const key = `${step.x},${step.y}`;
    if (this.lastDrag?.drag === d && this.lastDrag.key === key) return;
    this.lastDrag = { drag: d, key };
    let cmd: Command;
    switch (d.kind) {
      case 'move':
        cmd = moveSelection(d.sel, step.x, step.y);
        break;
      case 'segment':
        cmd = moveSegment(d.wire, d.index, step.x, step.y);
        break;
      case 'end':
        if (step.x !== 0 || step.y !== 0) d.moved = true;
        cmd = moveWireEnd(d.wire, d.side, { x: d.from.x + step.x, y: d.from.y + step.y });
        break;
      case 'label': {
        const delta = step;
        if (delta.x === 0 && delta.y === 0) {
          this.set({ doc: d.startDoc });
          return;
        }
        // The offset lives in the part's frame: undo the part's rotation and mirror.
        const local = applyLinear(invert(partTransform(d.part)), delta);
        const start = d.part.labels[d.which];
        cmd = setLabelOffset(d.part.id, d.which, {
          x: start.x + Math.round(local.x),
          y: start.y + Math.round(local.y),
        });
        break;
      }
      case 'resize': {
        const delta = step;
        const w = Math.max(MIN_TEXT_SIZE, d.w + delta.x);
        const h = Math.max(MIN_TEXT_SIZE, d.h + delta.y);
        if (w === d.w && (h === d.h || d.item.kind === 'bom')) {
          this.set({ doc: d.startDoc });
          return;
        }
        cmd = d.item.kind === 'bom' ? setBom({ w }) : updateText(d.item.id, { w, h });
        break;
      }
    }
    try {
      // A position that collapses a wire is skipped: the drag stays at the last valid one.
      const doc = this.verify(cmd(d.startDoc));
      // A dragged end shows what it will connect to on release (ADR-020).
      this.set(d.kind === 'end' ? { doc, hover: endTarget(doc, d) } : { doc });
    } catch (e) {
      if (!(e instanceof CommandError)) throw e;
    }
  }

  pointerDown(at: Point, r: HitRadii, mods: PointerMods = {}): void {
    this.pointerMove(at, r, mods);
    const { tool, hover, cursor, wire } = this.state;
    if (!cursor) return;
    const doc = this.history.doc;

    if (tool.kind === 'place' && tool.set !== undefined) {
      const placed = setPlacements(getElementSet(tool.set), cursor, tool.rotation, tool.mirror);
      const elements = placed.map((e) => ({ ...e, id: this.newId() }));
      const selection = elements.map((e) => ({ kind: 'part' as const, id: e.id }));
      if (this.run(addPackage(elements), mods.once ? { selection } : {}) && mods.once)
        this.set({ tool: { kind: 'select' } });
      return;
    }
    if (tool.kind === 'place') {
      const placement = { x: cursor.x, y: cursor.y, rotation: tool.rotation, mirror: tool.mirror };
      const sym = getSymbol(tool.symbol);
      const id = this.newId();
      if (!mods.once) {
        this.run(addPart(sym, placement, id, elementsLike(sym)));
        return;
      }
      if (
        this.run(addPart(sym, placement, id, elementsLike(sym)), {
          selection: [{ kind: 'part', id }],
        })
      )
        this.set({ tool: { kind: 'select' } });
      return;
    }
    if (tool.kind === 'text') {
      const id = this.newId();
      const text = DOC_STRINGS[doc.lang].textPlaceholder;
      const block = { id, x: cursor.x, y: cursor.y, w: 6000, h: 1500, text, ...PLAIN_TEXT };
      if (this.run(addText(block), { selection: [{ kind: 'text', id }] }))
        this.set({ tool: { kind: 'select' } });
      return;
    }
    if (tool.kind === 'junction') {
      this.junctionAt(cursor);
      return;
    }

    if (wire) {
      const first = wire.points[0];
      if (hover) {
        // A click on the starting point itself: nothing to draw yet.
        if (wire.points.length === 1 && first && samePoint(first, hover.at)) return;
        this.finishWire(hover.target, hover.at);
        return;
      }
      const last = wire.points[wire.points.length - 1];
      if (last && samePoint(last, cursor)) {
        // Double click / second click on the same point: a free end. A refused wire keeps the draft.
        if (wire.points.length < 2) this.set({ wire: null });
        else this.finishWire({ kind: 'free', at: last }, last);
        return;
      }
      this.set({ wire: { ...wire, points: previewPath(wire.points, cursor, this.state.slant) } });
      return;
    }

    if (hover) {
      const end = freeEndAt(doc, hover);
      if (end) {
        this.drag = {
          kind: 'end',
          startDoc: doc,
          grab: at,
          ...end,
          from: hover.at,
          hit: hover,
          moved: false,
          r,
        };
        this.set({ dragging: true, message: null });
        return;
      }
      this.set({ wire: { start: hover.target, points: [hover.at] }, selection: [] });
      return;
    }
    if (tool.kind === 'wire') {
      this.set({ wire: { start: { kind: 'free', at: cursor }, points: [cursor] }, selection: [] });
      return;
    }
    this.selectDown(at, r, mods.shift === true);
  }

  /**
   * Would a pointer-down at p start a drag of something already selected? The same order as
   * `pointerDown`: a pin or a node under p starts a wire, so it is no grab. A finger drags only
   * what is selected; elsewhere it pans the sheet (ADR-032). Changes nothing.
   */
  grabsSelected(at: Point, r: HitRadii): boolean {
    if (this.state.tool.kind !== 'select' || this.state.wire || this.drag) return false;
    const doc = this.history.doc;
    const selection = this.state.selection;
    const hover = snapAt(doc, at, snap(at), r, false);
    if (hover) {
      const end = freeEndAt(doc, hover);
      return end !== null && isSelected(selection, { kind: 'wire', id: end.wire });
    }
    const target = this.grabTarget(at, r, false);
    if (!target) return false;
    if (target.kind === 'resize') return true;
    if (target.kind === 'label') return isSelected(selection, { kind: 'part', id: target.part.id });
    return isSelected(selection, target.item);
  }

  /** The finger is lifted: no hover mark and no ghost stay behind; a wire draft keeps its point. */
  pointerLeave(): void {
    const cursor = this.state.wire ? this.state.cursor : null;
    if (this.state.hover !== null || this.state.cursor !== cursor)
      this.set({ hover: null, cursor });
  }

  /** What the select tool would take at p: resize handle, label, object, or nothing. */
  private grabTarget(at: Point, r: HitRadii, shift: boolean): GrabTarget | null {
    const doc = this.history.doc;
    const layout = this.layout(doc);
    const selection = this.state.selection;
    const only = selection.length === 1 ? selection[0] : undefined;

    // Resize handle of the single selected text block or parts list.
    if (!shift && only && (only.kind === 'text' || only.kind === 'bom')) {
      const handle = this.resizeHandle(only);
      if (handle && Math.hypot(handle.at.x - at.x, handle.at.y - at.y) <= r.pin)
        return { kind: 'resize', item: only, w: handle.w, h: handle.h };
    }
    // A label is grabbed before the part behind it.
    const label = shift ? undefined : layout?.labels.find((l) => inBox(l.box, at, r.part));
    const labelPart = label && doc.parts.find((p) => p.id === label.part);
    if (label && labelPart) return { kind: 'label', part: labelPart, which: label.which };
    const item = itemAt(doc, layout, at, r);
    return item ? { kind: 'item', item } : null;
  }

  /** Pointer-down of the select tool: label, resize handle, object, or the start of a rubber band. */
  private selectDown(at: Point, r: HitRadii, shift: boolean): void {
    const doc = this.history.doc;
    const selection = this.state.selection;
    const target = this.grabTarget(at, r, shift);
    if (target?.kind === 'resize') {
      const { item, w, h } = target;
      this.drag = { kind: 'resize', startDoc: doc, grab: at, item, w, h };
      this.set({ dragging: true, message: null });
      return;
    }
    if (target?.kind === 'label') {
      const { part, which } = target;
      this.drag = { kind: 'label', startDoc: doc, grab: at, part, which };
      this.set({ selection: [{ kind: 'part', id: part.id }], dragging: true, message: null });
      return;
    }
    if (!target) {
      this.drag = { kind: 'marquee', from: at, add: shift };
      this.set({ selection: shift ? selection : [], message: null });
      return;
    }
    const item = target.item;
    if (shift) {
      this.set({ selection: toggleItem(selection, item), message: null });
      return;
    }
    const sel = isSelected(selection, item) ? selection : [item];
    // A single wire held at an end: the grabbed segment moves, not the whole wire (ADR-019).
    const wire =
      item.kind === 'wire' && sel.length === 1 && doc.wires.find((w) => w.id === item.id);
    if (wire && (wire.a.kind !== 'free' || wire.b.kind !== 'free')) {
      const index = segmentAt(doc, wire, at);
      this.drag = { kind: 'segment', startDoc: doc, grab: at, wire: wire.id, index, item };
      this.set({ selection: sel, dragging: true, message: null });
      return;
    }
    this.drag = { kind: 'move', startDoc: doc, grab: at, sel, item };
    this.set({ selection: sel, dragging: true, message: null });
  }

  /**
   * The pointer's shape at p: an open hand over what a drag moves, a closed one while it moves,
   * a diagonal arrow on a resize handle; null (crosshair) where a click starts a wire, places
   * something or starts a rubber band. Call it after `pointerMove`: it reads the hover target.
   */
  cursorAt(at: Point, r: HitRadii): PointerShape | null {
    const d = this.drag;
    if (d) return d.kind === 'resize' ? 'resize' : d.kind === 'marquee' ? null : 'grabbing';
    if (this.state.tool.kind !== 'select' || this.state.wire || this.state.hover) return null;
    const target = this.grabTarget(at, r, false);
    if (!target) return null;
    return target.kind === 'resize' ? 'resize' : 'grab';
  }

  /** Bottom-right corner of a text block or of the parts list, with its current size. */
  resizeHandle(item: SelItem): { at: Point; w: number; h: number } | null {
    const doc = this.state.doc;
    if (item.kind === 'text') {
      const t = doc.texts.find((q) => q.id === item.id);
      return t ? { at: { x: t.x + t.w, y: t.y + t.h }, w: t.w, h: t.h } : null;
    }
    if (item.kind === 'bom') {
      const box = this.layout(doc)?.bom;
      return box ? { at: { x: box.x1, y: box.y1 }, w: doc.bom.w, h: box.y1 - box.y0 } : null;
    }
    return null;
  }

  /** Esc, pointercancel or lost capture during a drag: everything goes back, nothing is recorded. */
  cancelDrag(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.kind === 'marquee') this.set({ marquee: null });
    else this.set({ doc: d.startDoc, dragging: false });
  }

  pointerUp(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.kind === 'marquee') {
      const box = this.state.marquee;
      const doc = this.history.doc;
      const inside = box ? itemsInside(doc, this.layout(doc)?.bom ?? null, box) : [];
      const base = d.add ? this.state.selection : [];
      this.set({
        marquee: null,
        selection: [...base, ...inside.filter((i) => !isSelected(base, i))],
      });
      return;
    }
    const preview = this.state.doc;
    if (d.kind === 'end' && !d.moved) {
      // No move: a click on the free end starts a wire there (SPEC §2.4).
      this.set({
        dragging: false,
        wire: { start: d.hit.target, points: [d.hit.at] },
        selection: [],
      });
      return;
    }
    if (d.kind === 'end' && preview === d.startDoc) {
      // Moved and brought back, or every position refused: nothing to record.
      this.set({ dragging: false, hover: null, selection: [{ kind: 'wire', id: d.wire }] });
      return;
    }
    if (d.kind === 'end') {
      // Released on a pin, a node or a wire: the end connects to it; a refusal leaves it free.
      const target = endTarget(preview, d);
      let done = preview;
      if (target) {
        try {
          done = this.verify(attachWireEnd(d.wire, d.side, target.target, this.newId)(preview));
        } catch (e) {
          if (!(e instanceof CommandError)) throw e;
        }
      }
      done = this.settle(done, d.startDoc);
      this.history.push(done);
      // The hover still marks the old place of the end: the next mouse move finds it again.
      this.committed({
        dragging: false,
        message: null,
        hover: null,
        // Joined to the free end of another wire, the wire may have merged into it.
        selection: validSelection(done, [{ kind: 'wire', id: d.wire }]),
      });
      return;
    }
    if (preview !== d.startDoc) {
      this.history.push(this.settle(preview, d.startDoc));
      this.committed({ dragging: false, message: null });
    } else if (d.kind === 'move' || d.kind === 'segment') {
      this.set({ dragging: false, selection: [d.item] });
    } else {
      this.set({ dragging: false });
    }
  }

  /** The "Узел" tool and the context menu: connect what meets at the point. */
  junctionAt(at: Point): boolean {
    return this.run(placeJunction(at, this.newId));
  }

  /**
   * The junction dot under the pointer, for the context menu (same radius as a wire end snap):
   * a node, or a pin with two or more wires (owner, 2026-12-19).
   */
  junctionUnder(at: Point, r: HitRadii): Junction | null {
    const doc = this.history.doc;
    const hit = snapAt(doc, at, at, r, false);
    if (hit?.target.kind === 'node') return { kind: 'node', node: hit.target.node };
    if (hit?.target.kind !== 'pin') return null;
    // Every pin on the spot: the wires may sit on a pin lying under the one the hit test found.
    const ends = doc.wires.flatMap((w) => [w.a, w.b]);
    for (const p of conductorsAt(doc, hit.at).pins) {
      const mine = ends.filter((e) => e.kind === 'pin' && e.part === p.part && e.pin === p.pin);
      if (mine.length >= 2) return { kind: 'pin', part: p.part, pin: p.pin };
    }
    return null;
  }

  /**
   * A "touch without connection" marker under the pointer (same radius as a wire end snap):
   * the context menu then names its first item «Соединить» (owner, 2026-12-19).
   */
  touchUnder(at: Point, r: HitRadii): boolean {
    return touches(this.history.doc).some((p) => Math.hypot(p.x - at.x, p.y - at.y) <= r.pin);
  }

  /** The context menu: delete a junction; the wires stay, the connection goes. */
  removeJunction(target: Junction): boolean {
    return this.run(removeJunction(target, this.newId));
  }

  /**
   * The right mouse button (owner, 2026-11-24). While a wire is drawn, a part is placed or
   * another tool is on, it acts as Esc pressed until the "Выбор" tool: the wire ends where it is,
   * the tool switches to selection. Returns false when there is nothing to leave: the context
   * menu opens then.
   */
  secondaryClick(): boolean {
    if (this.drag) {
      this.cancelDrag();
      return true;
    }
    const busy = this.state.wire !== null || this.state.tool.kind !== 'select';
    if (!busy) return false;
    if (this.state.wire) this.finishFree();
    if (this.state.tool.kind !== 'select') this.setTool({ kind: 'select' });
    return true;
  }

  /** Returns false when the wire was refused; the draft is then kept so the user can go on. */
  private finishWire(end: WireTarget, endAt: Point): boolean {
    const draft = this.state.wire;
    if (!draft) return false;
    const path = previewPath(draft.points, endAt, this.state.slant);
    return this.run(
      connectWire(
        { id: this.newId(), a: draft.start, b: end, bends: path.slice(1, -1) },
        this.newId,
      ),
      { wire: null, hover: null },
    );
  }

  /** Esc / double click: the wire ends at the last fixed point, as a free end (SPEC §2.4). */
  private finishFree(): void {
    const draft = this.state.wire;
    const last = draft?.points[draft.points.length - 1];
    if (!draft || !last || draft.points.length < 2) {
      this.set({ wire: null });
      return;
    }
    // Esc always leaves the wire tool's draft, even when the wire is refused.
    if (!this.finishWire({ kind: 'free', at: last }, last)) this.set({ wire: null });
  }

  // --- clipboard (inside the editor, not the system one) ---

  copy(): void {
    const clip = copySelection(this.history.doc, this.state.selection);
    if (isEmptyClip(clip)) return;
    this.clip = clip;
    this.pasteCount = 0;
    this.set({ canPaste: true });
  }

  /** Each paste lands one step further, so repeated pastes do not cover each other. */
  paste(): void {
    if (!this.clip) return;
    this.pasteCount++;
    this.pasteAt(this.clip, this.pasteCount * PASTE_STEP);
  }

  duplicate(): void {
    const clip = copySelection(this.history.doc, this.state.selection);
    if (!isEmptyClip(clip)) this.pasteAt(clip, PASTE_STEP);
  }

  private pasteAt(clip: Clip, offset: number): void {
    this.cancelTransient();
    const doc = this.history.doc;
    let sized: Clip;
    try {
      sized = clipAtScale(clip, doc.style.partScale);
    } catch (e) {
      // A refusal shows its message, like any refused command.
      this.run(() => {
        throw e;
      });
      return;
    }
    const r = pasteClip(doc, sized, { x: offset, y: offset }, this.newId, elementsLike);
    this.run(() => r.doc, { selection: r.selection, tool: { kind: 'select' } });
  }

  /** Everything that can be selected, in the tool «Выбор» (Mod+A, ADR-048). */
  selectAll(): void {
    if (this.drag || this.state.wire) return;
    const doc = this.history.doc;
    const selection: SelItem[] = [
      ...doc.parts.map((p) => ({ kind: 'part' as const, id: p.id })),
      ...doc.wires.map((w) => ({ kind: 'wire' as const, id: w.id })),
      ...doc.texts.map((t) => ({ kind: 'text' as const, id: t.id })),
      ...(doc.bom.visible ? [BOM_ITEM] : []),
    ];
    this.set({ tool: { kind: 'select' }, selection, cursor: null, hover: null, message: null });
  }

  /**
   * The object the context menu is opened over (ADR-048): it becomes the selection, unless
   * it already belongs to it (a group stays a group). False over empty sheet: the selection
   * is left as it is. Nothing is grabbed: no drag starts.
   */
  contextTarget(at: Point, r: HitRadii): boolean {
    if (this.drag || this.state.wire || this.state.tool.kind !== 'select') return false;
    const target = this.grabTarget(at, r, false);
    if (!target) return false;
    const item: SelItem =
      target.kind === 'label' ? { kind: 'part', id: target.part.id } : target.item;
    if (!isSelected(this.state.selection, item)) this.set({ selection: [item], message: null });
    return true;
  }

  deleteSelected(): void {
    const { selection, wire } = this.state;
    if (this.drag || wire || selection.length === 0) return;
    this.run(deleteSelection(selection), { selection: [] });
  }

  // --- keyboard ---

  key(action: KeyAction): void {
    const { tool, wire } = this.state;
    switch (action) {
      case 'wire':
        this.setTool({ kind: 'wire' });
        return;
      case 'junction':
        this.setTool({ kind: 'junction' });
        return;
      case 'rotate':
      case 'mirror-x':
      case 'mirror-y': {
        if (tool.kind === 'place') {
          const p = { x: 0, y: 0, rotation: tool.rotation, mirror: tool.mirror };
          const q =
            action === 'rotate'
              ? rotatedPlacement(p)
              : mirroredPlacement(p, action === 'mirror-x' ? 'x' : 'y');
          this.set({ tool: { ...tool, rotation: q.rotation, mirror: q.mirror } });
          return;
        }
        const part = this.selectedPart();
        if (this.drag || !part) return;
        this.run(
          action === 'rotate'
            ? rotatePart(part.id)
            : mirrorPart(part.id, action === 'mirror-x' ? 'x' : 'y'),
        );
        return;
      }
      case 'escape':
        if (this.drag) this.cancelDrag();
        else if (wire) this.finishFree();
        else if (tool.kind !== 'select') this.setTool({ kind: 'select' });
        else this.set({ selection: [], message: null });
        return;
      case 'delete':
        this.deleteSelected();
        return;
      case 'copy':
        this.copy();
        return;
      case 'paste':
        this.paste();
        return;
      case 'duplicate':
        this.duplicate();
        return;
      case 'select-all':
        this.selectAll();
        return;
      case 'undo':
        this.undo();
        return;
      case 'redo':
        this.redo();
        return;
      case 'fit':
        return; // handled by the canvas (viewport is not editor state)
      case 'nudge-left':
      case 'nudge-right':
      case 'nudge-up':
      case 'nudge-down': {
        // The same command as a drag by one grid step, one history step per press (ADR-033).
        const { selection } = this.state;
        if (this.drag || wire || tool.kind !== 'select' || selection.length === 0) return;
        const [dx, dy] = NUDGE[action];
        this.run(moveSelection(selection, dx * GRID_STEP, dy * GRID_STEP));
        return;
      }
    }
  }

  /** The part, when exactly one part is selected (properties panel, R/X/Y). */
  selectedPart(): Part | null {
    const s = this.state.selection;
    const only = s.length === 1 ? s[0] : undefined;
    if (only?.kind !== 'part') return null;
    return this.state.doc.parts.find((p) => p.id === only.id) ?? null;
  }
}

/** The free wire end the hover is on: which wire and which side, or null. */
function freeEndAt(doc: Doc, hover: SnapHit): { wire: string; side: 'a' | 'b' } | null {
  const t = hover.target;
  if (t.kind !== 'wire') return null;
  const w = doc.wires.find((q) => q.id === t.wire);
  if (!w) return null;
  for (const side of ['a', 'b'] as const) {
    const e = w[side];
    if (e.kind === 'free' && samePoint(e.at, t.at)) return { wire: w.id, side };
  }
  return null;
}

/**
 * What the dragged free end lies on in `doc`: a pin, a node, the free end of another wire or a
 * point of another wire. Only an exact hit counts: the end does not jump to a nearby pin.
 */
function endTarget(
  doc: Doc,
  d: { readonly wire: string; readonly side: 'a' | 'b'; readonly r: HitRadii },
): SnapHit | null {
  const wire = doc.wires.find((w) => w.id === d.wire);
  const end = wire?.[d.side];
  if (!end || end.kind !== 'free') return null;
  const others = { ...doc, wires: doc.wires.filter((w) => w.id !== d.wire) };
  const hit = snapAt(others, end.at, end.at, d.r, true);
  return hit && samePoint(hit.at, end.at) ? hit : null;
}

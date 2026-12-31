import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
} from 'react';
import type { Junction } from '../../commands/wires.ts';
import { CATALOG, getElementSet } from '../../catalog/index.ts';
import { setPlacements } from '../../editor/element-set.ts';
import type { EditorStore, PointerShape } from '../../editor/store.ts';
import { GRID_STEP, pan, snap, toSheet, zoomAt, type Viewport } from '../../editor/viewport.ts';
import { previewPath } from '../../editor/wire-tool.ts';
import { partBounds, wirePoints } from '../../model/geometry.ts';
import { freeEnds, textBounds, touches, type Box } from '../../model/warnings.ts';
import { exportWarnings } from '../../editor/export-warnings.ts';
import { isMacPlatform } from '../../editor/keys.ts';
import { wheelAction } from '../../editor/wheel.ts';
import { SpaceTap } from '../../editor/space-tap.ts';
import {
  applyView,
  LONG_PRESS_MS,
  touchRadii,
  TouchGesture,
  type GestureAction,
} from '../../editor/touch-gesture.ts';
import { ui } from '../strings.ts';
import { pageSize } from '../../model/page.ts';
import { ScenePrims } from '../../render-svg/index.ts';
import { documentScene, layoutDocument, type FontSet } from '../../scene/index.ts';
import type { Point } from '../../units/index.ts';
import { idsOf } from '../../model/selection.ts';
import { partsDoc, singlePartDoc } from '../../model/single-part.ts';
import { menuStart } from './menu-place.ts';
import { useEditor } from './use-editor.ts';

/** Hit radii in screen px (SPEC §4: hit areas are set in screen pixels, not by stroke width). */
const HIT_PX = { pin: 9, wire: 6, part: 3, text: 8 };
const ACCENT = '#1565c0';
/** CSS cursor per pointer shape; no shape → the canvas's own crosshair (or grab while panning). */
const CURSOR: Record<PointerShape, string> = {
  grab: 'grab',
  grabbing: 'grabbing',
  resize: 'nwse-resize',
};
const WARN = '#d84315';
/**
 * A menu opened by a long finger press stands this far (px) right of and below the finger, so
 * the lift does not land on its first item (ADR-032).
 */
const FINGER_MENU_OFFSET = 24;
/** The browser's own context menu this soon (ms) after a finger lifted belongs to that finger. */
const FINGER_MENU_AFTER_LIFT = 300;

interface Props {
  readonly store: EditorStore;
  readonly fonts: FontSet;
  readonly viewport: Viewport;
  readonly onViewport: (v: Viewport | ((v: Viewport) => Viewport)) => void;
  readonly onSize: (size: { w: number; h: number }) => void;
  /** A dialog is open: Space does not switch the tool behind it. */
  readonly keysOff?: boolean;
}

interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly danger?: boolean;
  readonly run: () => void;
}

const grow = (b: Box, d: number): Box => ({
  x0: b.x0 - d,
  y0: b.y0 - d,
  x1: b.x1 + d,
  y1: b.y1 + d,
});

export function Canvas({
  store,
  fonts,
  viewport: v,
  onViewport,
  onSize,
  keysOff = false,
}: Props): ReactElement {
  const st = useEditor(store);
  const host = useRef<HTMLDivElement>(null);
  const panning = useRef<{ x: number; y: number } | null>(null);
  const [space, setSpace] = useState(false);
  /** The last press was a finger: the «Готово» button shows (ADR-032). Pen = mouse. */
  const [touchUi, setTouchUi] = useState(false);
  const keysOffRef = useRef(keysOff);
  useEffect(() => {
    keysOffRef.current = keysOff;
  }, [keysOff]);
  const doc = st.doc;
  const page = pageSize(doc.page.format, doc.page.orientation);
  const layout = useMemo(
    () => store.layout(doc) ?? layoutDocument(doc, fonts),
    [store, doc, fonts],
  );
  const scene = layout.scene;
  const warn = useMemo(() => exportWarnings(doc, layout), [doc, layout]);
  const touching = useMemo(() => touches(doc), [doc]);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    at: Point;
    node: Junction | null;
    touch: boolean;
    /** How far (px) the menu stands from the pointer: a finger's offset (ADR-032), 0 for a mouse. */
    gap: number;
    /** An object is under the pointer: it is selected, the menu acts on the selection (ADR-048). */
    object: boolean;
  } | null>(null);
  const menuEl = useRef<HTMLDivElement>(null);
  // An open menu closes by Esc (that press does nothing else), by any other key and by a press
  // anywhere outside it.
  const menuOpen = menu !== null;
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (e: globalThis.PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest('.context-menu'))) setMenu(null);
    };
    // Any other key closes the menu and acts as usual: the menu would show a stale selection.
    // Arrows only close it: with a menu open they move nothing (ADR-033).
    const esc = (e: KeyboardEvent) => {
      setMenu(null);
      if (e.code.startsWith('Arrow')) e.stopPropagation();
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [menuOpen]);
  // The menu stays inside the canvas: near the right or the bottom edge it opens the other way.
  useLayoutEffect(() => {
    const el = menuEl.current;
    const box = host.current;
    if (!menu || !el || !box) return;
    el.style.left = `${menuStart(menu.x, el.offsetWidth, box.clientWidth, menu.gap)}px`;
    el.style.top = `${menuStart(menu.y, el.offsetHeight, box.clientHeight, menu.gap)}px`;
  });
  const ghost = useMemo(() => {
    const t = st.tool;
    if (t.kind !== 'place' || !st.cursor) return null;
    if (t.set !== undefined) {
      // A set of elements (ADR-041): every element at its place, each with the document's
      // snapshot when it has one, as it will land.
      const placed = setPlacements(getElementSet(t.set), st.cursor, t.rotation, t.mirror);
      const many = partsDoc(
        placed.map((e) => {
          const sym = doc.symbols[e.sym.id] ?? e.sym;
          const n = sym.unit?.n ?? 0;
          return {
            sym,
            at: e.at,
            labels: { designator: `${sym.prefix ?? ''}?.${n}`, value: sym.defaultValue ?? '' },
          };
        }),
      );
      return documentScene({ ...many, style: doc.style, text: doc.text }, fonts);
    }
    // The part lands with the document's snapshot when it has one (an old schematic keeps the
    // version it was drawn with), so the ghost shows that one too.
    const sym = doc.symbols[t.symbol] ?? CATALOG.find((q) => q.id === t.symbol);
    if (!sym) return null;
    const one = singlePartDoc(
      sym,
      { ...st.cursor, rotation: t.rotation, mirror: t.mirror },
      { designator: sym.prefix ? `${sym.prefix}?` : null, value: sym.defaultValue ?? '' },
    );
    return documentScene({ ...one, style: doc.style, text: doc.text }, fonts);
  }, [st.tool, st.cursor, doc.style, doc.text, doc.symbols, fonts]);

  // Canvas size.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => onSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [onSize]);

  // Wheel: pinch (ctrl/⌘) or a mouse wheel zooms around the cursor; two-finger scroll pans.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const mac = isMacPlatform(navigator.platform);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const at = { x: e.clientX - r.left, y: e.clientY - r.top };
      const action = wheelAction(e, mac);
      if (action.kind === 'zoom') onViewport((vp) => zoomAt(vp, at, action.factor));
      else onViewport((vp) => pan(vp, action.dx, action.dy));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [onViewport]);

  // Space held = pan by dragging. A short press (no mouse button meanwhile) leaves the wire,
  // the part or the tool for "Выбор", as the right button does (ADR-027).
  useEffect(() => {
    const isField = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const isAlt = (e: KeyboardEvent) => e.code === 'AltLeft' || e.code === 'AltRight';
    // Alt held for a click on the sheet: its release must not open the browser menu (Windows),
    // even when that click finished the wire.
    let altClicked = false;
    const altClick = (e: { altKey: boolean }) => {
      if (e.altKey) altClicked = true;
    };
    const tap = new SpaceTap();
    const pointerDown = (e: globalThis.PointerEvent) => {
      altClick(e);
      tap.pointerDown();
      setTouchUi(e.pointerType === 'touch');
    };
    const pointerUp = () => tap.pointerUp();
    // Menus and dialogs keep Space for their own buttons.
    const inPopup = (t: EventTarget | null) =>
      t instanceof Element && t.closest('[role=menu],[role=dialog],[role=alertdialog]') !== null;
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isField(e.target) && !inPopup(e.target)) {
        e.preventDefault();
        setSpace(true);
        if (!e.repeat) tap.spaceDown();
      }
      // Option/Alt: a slanted wire leg (ADR-024). While a wire is drawn, the browser must not
      // take Alt for its menu (Windows).
      if (isAlt(e) && !isField(e.target)) {
        if (store.getState().wire) e.preventDefault();
        store.setSlant(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpace(false);
        const short = tap.spaceUp();
        if (short && !keysOffRef.current && !isField(e.target) && !inPopup(e.target)) {
          e.preventDefault();
          store.secondaryClick();
        }
      }
      if (isAlt(e)) {
        if (store.getState().wire || altClicked) e.preventDefault();
        altClicked = false;
        store.setSlant(false);
      }
    };
    const blur = () => {
      store.setSlant(false);
      tap.reset();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    window.addEventListener('pointerdown', pointerDown);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', pointerUp);
    return () => {
      window.removeEventListener('pointerdown', pointerDown);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', pointerUp);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [store]);

  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = host.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const radii = {
    pin: HIT_PX.pin / v.scale,
    wire: HIT_PX.wire / v.scale,
    part: HIT_PX.part / v.scale,
    text: HIT_PX.text / v.scale,
  };

  // Set on the element directly: a mouse move must not re-render the canvas.
  const showCursor = (shape: PointerShape | null) => {
    const el = host.current;
    if (el) el.style.cursor = shape && !space && !panning.current ? CURSOR[shape] : '';
  };
  // The last pointer position seen: WebKit sends lostpointercapture with clientX/Y = 0.
  const lastAt = useRef<Point | null>(null);
  const cursorAt = (e?: PointerEvent) => {
    if (e) lastAt.current = local(e);
    const at = lastAt.current;
    showCursor(at ? store.cursorAt(toSheet(v, at), radii) : null);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      onTouchDown(e);
      return;
    }
    // A field still being edited commits on blur — before the click changes the selection.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (e.button === 1 || (e.button === 0 && space)) {
      e.preventDefault();
      panning.current = { x: e.clientX, y: e.clientY };
      return;
    }
    setMenu(null);
    if (e.button !== 0) return;
    // Ctrl+click on macOS is the right button: the context-menu event follows, no click here.
    if (e.ctrlKey && isMacPlatform(navigator.platform)) return;
    store.pointerDown(toSheet(v, local(e)), radii, { shift: e.shiftKey, alt: e.altKey });
    cursorAt(e);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      onTouchMove(e);
      return;
    }
    const p = panning.current;
    if (p) {
      onViewport((vp) => pan(vp, e.clientX - p.x, e.clientY - p.y));
      panning.current = { x: e.clientX, y: e.clientY };
      return;
    }
    store.pointerMove(toSheet(v, local(e)), radii, { alt: e.altKey });
    cursorAt(e);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      onTouchEnd(e, false);
      return;
    }
    if (panning.current) panning.current = null;
    else store.pointerUp();
    cursorAt(e);
  };
  // The system took the pointer away (gesture, window switch): drop the drag, record nothing.
  // Also after every pointer-up (the capture is released then): the shape follows the pointer.
  const onPointerCancel = () => {
    panning.current = null;
    store.cancelDrag();
    cursorAt();
  };

  // --- Fingers (ADR-032): a gesture recogniser between the events and the editor. ---
  const gesture = useRef(new TouchGesture());
  const longPress = useRef<{ timer: number; id: number } | null>(null);
  /** When a finger last lifted from the canvas: the browser's context menu after it is ignored. */
  const lastLift = useRef(0);
  /** The editor's drag was started by a finger (not by a mouse on a touch laptop). */
  const fingerDrag = useRef(false);
  // The long-press timer fires after a render or two: it reads the viewport from here.
  const view = useRef(v);
  useEffect(() => {
    view.current = v;
  }, [v]);
  const stopLongPress = () => {
    if (longPress.current) window.clearTimeout(longPress.current.timer);
    longPress.current = null;
  };
  useEffect(() => stopLongPress, []);
  const fingerRadii = () => touchRadii(view.current.scale);
  const sheetAt = (p: Point) => toSheet(view.current, p);
  /** The right button at a screen point: leave the wire or the tool, or open the menu there. */
  const openMenuOr = (at: Point) => {
    if (store.secondaryClick()) {
      setMenu(null);
      return;
    }
    const p = sheetAt(at);
    setMenu({
      x: at.x + FINGER_MENU_OFFSET,
      y: at.y + FINGER_MENU_OFFSET,
      gap: FINGER_MENU_OFFSET,
      at: snap(p),
      node: store.junctionUnder(p, fingerRadii()),
      touch: store.touchUnder(p, fingerRadii()),
      object: store.contextTarget(p, fingerRadii()),
    });
  };
  const runGesture = (actions: readonly GestureAction[], id: number) => {
    for (const a of actions) {
      switch (a.kind) {
        case 'pan':
        case 'pinch':
          onViewport((vp) => applyView(vp, a));
          break;
        case 'tap':
          // A click on release: the logic of every tool stays the mouse's; a part is placed once.
          store.pointerDown(sheetAt(a.at), fingerRadii(), { once: true });
          store.pointerUp();
          store.pointerLeave();
          break;
        case 'dragStart':
          store.pointerDown(sheetAt(a.at), fingerRadii());
          fingerDrag.current = store.getState().dragging;
          if (!fingerDrag.current) gesture.current.toPan(id);
          break;
        case 'dragMove':
          store.pointerMove(sheetAt(a.at), fingerRadii());
          break;
        case 'dragEnd':
          fingerDrag.current = false;
          store.pointerUp();
          store.pointerLeave();
          break;
        case 'cancelDrag':
          fingerDrag.current = false;
          store.cancelDrag();
          store.pointerLeave();
          break;
        case 'longPress':
          openMenuOr(a.at);
          store.pointerLeave();
          break;
      }
    }
  };
  const onTouchDown = (e: PointerEvent) => {
    // As for the mouse: a field being edited commits first; a menu open closes.
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
    setMenu(null);
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      // A synthetic pointer cannot be captured; real fingers can.
    }
    const at = local(e);
    const g = gesture.current;
    // The first finger of a new touch: a finger whose release was lost does not linger.
    if (e.isPrimary) {
      g.reset();
      if (fingerDrag.current) store.cancelDrag();
      fingerDrag.current = false;
    }
    const actions = g.down(e.pointerId, at, store.grabsSelected(sheetAt(at), fingerRadii()));
    stopLongPress();
    if (g.waiting(e.pointerId)) {
      const id = e.pointerId;
      const timer = window.setTimeout(() => {
        longPress.current = null;
        runGesture(gesture.current.longPress(id), id);
      }, LONG_PRESS_MS);
      longPress.current = { timer, id };
    }
    runGesture(actions, e.pointerId);
  };
  const onTouchMove = (e: PointerEvent) => {
    const actions = gesture.current.move(e.pointerId, local(e));
    const lp = longPress.current;
    if (lp && !gesture.current.waiting(lp.id)) stopLongPress();
    runGesture(actions, e.pointerId);
  };
  const onTouchEnd = (e: PointerEvent, cancelled: boolean) => {
    lastLift.current = Date.now();
    const g = gesture.current;
    const actions = cancelled ? g.cancel(e.pointerId) : g.up(e.pointerId);
    const lp = longPress.current;
    if (lp && !g.waiting(lp.id)) stopLongPress();
    runGesture(actions, e.pointerId);
  };

  const px = (n: number) => n / v.scale; // screen px → sheet units
  // Selection overlays change with the document or the selection, not with pan and zoom.
  const { selWires, selBoxes } = useMemo(() => {
    const [parts, wires, texts] = (['part', 'wire', 'text'] as const).map((k) =>
      idsOf(st.selection, k),
    );
    const boxes: Box[] = [
      ...doc.parts.filter((p) => parts?.has(p.id)).map((p) => partBounds(doc, p)),
      ...doc.texts.filter((t) => texts?.has(t.id)).map(textBounds),
      ...(layout.bom && st.selection.some((s) => s.kind === 'bom') ? [layout.bom] : []),
    ];
    return { selWires: doc.wires.filter((w) => wires?.has(w.id)), selBoxes: boxes };
  }, [doc, st.selection, layout.bom]);
  const only = st.selection.length === 1 ? st.selection[0] : undefined;
  const handle = only && !st.marquee ? store.resizeHandle(only) : null;
  const draftEnd = st.hover?.at ?? st.cursor;
  const draft = st.wire && draftEnd ? previewPath(st.wire.points, draftEnd, st.slant) : null;
  const free = useMemo(() => freeEnds(doc), [doc]);
  const frame = (b: Box, key: string, color: string, testId?: string) => (
    <rect
      key={key}
      x={b.x0}
      y={b.y0}
      width={b.x1 - b.x0}
      height={b.y1 - b.y0}
      fill="none"
      stroke={color}
      strokeWidth={px(1)}
      strokeDasharray={`${px(3)} ${px(3)}`}
      data-testid={testId}
    />
  );
  // The right button leaves a wire, a part being placed or another tool, as Esc does, and
  // switches to "Выбор"; with nothing going on it opens the menu (owner, 2026-11-24).
  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    // A long finger press: the canvas's own timer answers it (ADR-032), not the browser's menu.
    // Only a finger's menu is ignored: a mouse right click on a touch laptop still works.
    const fromFinger =
      (e.nativeEvent as { pointerType?: string }).pointerType === 'touch' ||
      gesture.current.fingers() > 0 ||
      Date.now() - lastLift.current < FINGER_MENU_AFTER_LIFT;
    if (fromFinger) return;
    if (store.secondaryClick()) {
      setMenu(null);
      cursorAt();
      return;
    }
    const at = toSheet(v, local(e));
    setMenu({
      ...local(e),
      gap: 0,
      at: snap(at),
      node: store.junctionUnder(at, radii),
      touch: store.touchUnder(at, radii),
      object: store.contextTarget(at, radii),
    });
  };
  /**
   * The items of the context menu, in groups (ADR-048). Over a junction or a «касание без
   * соединения» the junction items come first: that is what the click was for.
   */
  const menuGroups = (m: NonNullable<typeof menu>): MenuItem[][] => {
    const E = ui.editor;
    const junction: MenuItem[] = [
      {
        id: 'junction',
        label: m.touch ? E.connect : E.placeJunction,
        run: () => store.junctionAt(m.at),
      },
    ];
    const node = m.node;
    if (node)
      junction.push({
        id: 'remove-junction',
        label: E.removeJunction,
        run: () => store.removeJunction(node),
      });
    const object: MenuItem[] = [];
    if (m.object && st.selection.length > 0) {
      if (store.selectedPart())
        object.push(
          { id: 'rotate', label: E.rotate, run: () => store.key('rotate') },
          { id: 'mirror-x', label: E.mirrorX, run: () => store.key('mirror-x') },
          { id: 'mirror-y', label: E.mirrorY, run: () => store.key('mirror-y') },
        );
      // The parts list is not copied: alone it has nothing to copy.
      if (st.selection.some((s) => s.kind !== 'bom'))
        object.push(
          { id: 'copy', label: E.copy, run: () => store.copy() },
          { id: 'duplicate', label: E.duplicate, run: () => store.duplicate() },
        );
      object.push({
        id: 'delete',
        label: E.delete,
        danger: true,
        run: () => store.deleteSelected(),
      });
    } else if (st.canPaste) {
      object.push({ id: 'paste', label: E.paste, run: () => store.paste() });
    }
    const groups = m.node || m.touch ? [junction, object] : [object, junction];
    return groups.filter((g) => g.length > 0);
  };
  const gridVisible = GRID_STEP * v.scale >= 5;

  return (
    <div
      ref={host}
      className={`canvas${space ? ' panning' : ''}`}
      data-testid="canvas"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(e) => (e.pointerType === 'touch' ? onTouchEnd(e, true) : onPointerCancel())}
      // A finger ends with pointerup or pointercancel; its lost capture is no cancel (ADR-032).
      onLostPointerCapture={(e) => e.pointerType !== 'touch' && onPointerCancel()}
      onContextMenu={onContextMenu}
    >
      <svg width="100%" height="100%" data-testid="canvas-svg">
        <defs>
          <pattern id="grid" width={GRID_STEP} height={GRID_STEP} patternUnits="userSpaceOnUse">
            <circle cx={0} cy={0} r={px(0.9)} fill="#9aa4b1" />
          </pattern>
        </defs>
        <g transform={`matrix(${v.scale} 0 0 ${v.scale} ${v.ox} ${v.oy})`}>
          <rect x={0} y={0} width={page.width} height={page.height} fill="white" className="page" />
          {gridVisible && (
            <rect x={0} y={0} width={page.width} height={page.height} fill="url(#grid)" />
          )}
          <rect
            x={doc.page.margin}
            y={doc.page.margin}
            width={Math.max(0, page.width - 2 * doc.page.margin)}
            height={Math.max(0, page.height - 2 * doc.page.margin)}
            fill="none"
            stroke="#90a4ae"
            strokeWidth={px(1)}
            strokeDasharray={`${px(4)} ${px(4)}`}
          />
          <g data-testid="scene">
            <ScenePrims items={scene.items} fonts={fonts} />
          </g>
          {doc.texts.map((t) =>
            frame(
              textBounds(t),
              `t${t.id}`,
              warn.overflowing.includes(t.id) ? WARN : '#b0bec5',
              warn.overflowing.includes(t.id) ? 'text-overflow' : 'text-frame',
            ),
          )}
          {layout.bom && frame(layout.bom, 'bom', '#b0bec5', 'bom-frame')}
          {warn.offMargin.map((b, i) => frame(grow(b, px(4)), `m${i}`, WARN, 'off-margin'))}
          {warn.offPage.map((b, i) => frame(grow(b, px(4)), `p${i}`, '#b71c1c', 'off-page'))}
          {free.map((p, i) => (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r={px(5)}
              fill="none"
              stroke={WARN}
              strokeWidth={px(1.5)}
              data-testid="free-end"
            >
              <title>{ui.editor.freeEnd}</title>
            </circle>
          ))}
          {touching.map((p, i) => (
            <rect
              key={i}
              x={p.x - px(6)}
              y={p.y - px(6)}
              width={px(12)}
              height={px(12)}
              fill={WARN}
              fillOpacity={0.2}
              stroke={WARN}
              strokeWidth={px(1.5)}
              data-testid="touch"
            >
              <title>{ui.editor.touch}</title>
            </rect>
          ))}
          {selWires.map((w) => (
            <polyline
              key={w.id}
              points={wirePoints(doc, w)
                .map((q) => `${q.x},${q.y}`)
                .join(' ')}
              fill="none"
              stroke={ACCENT}
              strokeOpacity={0.35}
              strokeWidth={px(8)}
              strokeLinecap="round"
              strokeLinejoin="round"
              data-testid="selected-wire"
            />
          ))}
          {selBoxes.map((b, i) => (
            <rect
              key={i}
              x={b.x0 - px(6)}
              y={b.y0 - px(6)}
              width={b.x1 - b.x0 + px(12)}
              height={b.y1 - b.y0 + px(12)}
              fill="none"
              stroke={ACCENT}
              strokeWidth={px(1.5)}
              strokeDasharray={`${px(5)} ${px(3)}`}
              data-testid="selected-box"
            />
          ))}
          {handle && (
            <rect
              x={handle.at.x - px(5)}
              y={handle.at.y - px(5)}
              width={px(10)}
              height={px(10)}
              fill="white"
              stroke={ACCENT}
              strokeWidth={px(1.5)}
              data-testid="resize-handle"
            />
          )}
          {st.marquee && (
            <rect
              x={st.marquee.x0}
              y={st.marquee.y0}
              width={st.marquee.x1 - st.marquee.x0}
              height={st.marquee.y1 - st.marquee.y0}
              fill={ACCENT}
              fillOpacity={0.08}
              stroke={ACCENT}
              strokeWidth={px(1)}
              data-testid="marquee"
            />
          )}
          {ghost && (
            <g opacity={0.45} pointerEvents="none">
              <ScenePrims items={ghost.items} fonts={fonts} />
            </g>
          )}
          {draft && (
            <polyline
              points={draft.map((q) => `${q.x},${q.y}`).join(' ')}
              fill="none"
              stroke={ACCENT}
              strokeWidth={doc.style.base}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {st.hover && (
            <circle
              cx={st.hover.at.x}
              cy={st.hover.at.y}
              r={px(6)}
              fill={ACCENT}
              fillOpacity={0.25}
              stroke={ACCENT}
              strokeWidth={px(1.5)}
              data-testid="hover-pin"
            />
          )}
        </g>
      </svg>
      {touchUi && (st.wire || st.tool.kind !== 'select') && (
        <button
          className="btn-primary touch-done"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            store.secondaryClick();
            store.pointerLeave();
          }}
          data-testid="touch-done"
        >
          {ui.editor.touchDone}
        </button>
      )}
      <p className="tool-hint" data-testid="tool-hint">
        {ui.editor.hints[st.tool.kind]}
      </p>
      {menu && (
        <div
          ref={menuEl}
          className="context-menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {menuGroups(menu).map((group, i) => (
            <Fragment key={group[0]?.id}>
              {i > 0 && <hr />}
              {group.map((item) => (
                <button
                  key={item.id}
                  role="menuitem"
                  className={item.danger ? 'danger' : undefined}
                  onClick={() => {
                    item.run();
                    setMenu(null);
                  }}
                  data-testid={`menu-${item.id}`}
                >
                  {item.label}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

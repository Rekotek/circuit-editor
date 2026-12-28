import type { Point } from '../units/index.ts';
import { pan, zoomAt, type Viewport } from './viewport.ts';

/**
 * Finger gestures on the canvas (ADR-032), without the DOM. The canvas feeds pointer events of
 * `pointerType === 'touch'` in screen px and carries out the actions; mouse and pen never come
 * here. One finger: a tap on release, a drag of a selected object, otherwise a pan. A second
 * finger cancels what the first started and pinches: zoom around the midpoint and pan with it.
 */

/** A finger that moved less than this (screen px) is still a tap. */
export const TAP_SLOP = 10;
/** A finger held this long without moving acts as the right button. */
export const LONG_PRESS_MS = 500;

export type GestureAction =
  /** A click at the press point: pointer-down and pointer-up there. */
  | { readonly kind: 'tap'; readonly at: Point }
  /** The right button at the press point. */
  | { readonly kind: 'longPress'; readonly at: Point }
  /** Pointer-down at the press point: the drag starts where the finger landed. */
  | { readonly kind: 'dragStart'; readonly at: Point }
  | { readonly kind: 'dragMove'; readonly at: Point }
  | { readonly kind: 'dragEnd' }
  /** Drop the drag: everything goes back, nothing is recorded. */
  | { readonly kind: 'cancelDrag' }
  | { readonly kind: 'pan'; readonly dx: number; readonly dy: number }
  /** Pan by (dx, dy), then zoom by `factor` around `at` (the new midpoint). */
  | {
      readonly kind: 'pinch';
      readonly at: Point;
      readonly dx: number;
      readonly dy: number;
      readonly factor: number;
    };

type Mode =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'pending';
      readonly id: number;
      readonly start: Point;
      readonly grabs: boolean;
    }
  | { readonly kind: 'drag'; readonly id: number }
  | { readonly kind: 'pan'; readonly id: number }
  /** The long press fired: the rest of this touch does nothing. */
  | { readonly kind: 'held'; readonly id: number }
  | { readonly kind: 'pinch'; readonly a: number; readonly b: number };

const mid = (p: Point, q: Point): Point => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
const dist = (p: Point, q: Point): number => Math.hypot(p.x - q.x, p.y - q.y);

export class TouchGesture {
  private mode: Mode = { kind: 'idle' };
  private readonly points = new Map<number, Point>();

  /** Forget every finger: a new touch began, so any finger still known lost its release. */
  reset(): void {
    this.points.clear();
    this.mode = { kind: 'idle' };
  }

  /** How many fingers are down. */
  fingers(): number {
    return this.points.size;
  }

  /** A finger is down and still may become a tap or a long press. */
  waiting(id: number): boolean {
    return this.mode.kind === 'pending' && this.mode.id === id;
  }

  /** `grabs`: a drag from this point would move a selected object. */
  down(id: number, p: Point, grabs: boolean): GestureAction[] {
    this.points.set(id, p);
    const m = this.mode;
    if (m.kind === 'idle') {
      this.mode = { kind: 'pending', id, start: p, grabs };
      return [];
    }
    if (m.kind === 'pinch') return [];
    const first = m.id;
    if (first === id || !this.points.has(first)) {
      this.mode = { kind: 'pending', id, start: p, grabs };
      return [];
    }
    this.mode = { kind: 'pinch', a: first, b: id };
    return m.kind === 'drag' ? [{ kind: 'cancelDrag' }] : [];
  }

  move(id: number, p: Point): GestureAction[] {
    const prev = this.points.get(id);
    if (!prev) return [];
    const m = this.mode;
    if (m.kind === 'pinch') {
      if (id !== m.a && id !== m.b) return [];
      const other = this.points.get(id === m.a ? m.b : m.a);
      this.points.set(id, p);
      if (!other) return [];
      const m0 = mid(prev, other);
      const m1 = mid(p, other);
      const d0 = dist(prev, other);
      const d1 = dist(p, other);
      const factor = d0 > 0 && d1 > 0 ? d1 / d0 : 1;
      return [{ kind: 'pinch', at: m1, dx: m1.x - m0.x, dy: m1.y - m0.y, factor }];
    }
    this.points.set(id, p);
    if (m.kind === 'idle' || m.id !== id) return [];
    switch (m.kind) {
      case 'pending':
        if (dist(m.start, p) <= TAP_SLOP) return [];
        if (m.grabs) {
          this.mode = { kind: 'drag', id };
          return [
            { kind: 'dragStart', at: m.start },
            { kind: 'dragMove', at: p },
          ];
        }
        this.mode = { kind: 'pan', id };
        return [{ kind: 'pan', dx: p.x - m.start.x, dy: p.y - m.start.y }];
      case 'drag':
        return [{ kind: 'dragMove', at: p }];
      case 'pan':
        return [{ kind: 'pan', dx: p.x - prev.x, dy: p.y - prev.y }];
      case 'held':
        return [];
    }
  }

  /** The editor did not start a drag after `dragStart`: the finger pans instead. */
  toPan(id: number): void {
    if (this.mode.kind === 'drag' && this.mode.id === id) this.mode = { kind: 'pan', id };
  }

  up(id: number): GestureAction[] {
    return this.release(id, false);
  }

  /** pointercancel: the system took the finger; a drag goes back, a pending press is no tap. */
  cancel(id: number): GestureAction[] {
    return this.release(id, true);
  }

  longPress(id: number): GestureAction[] {
    const m = this.mode;
    if (m.kind !== 'pending' || m.id !== id) return [];
    this.mode = { kind: 'held', id };
    return [{ kind: 'longPress', at: m.start }];
  }

  private release(id: number, cancelled: boolean): GestureAction[] {
    if (!this.points.delete(id)) return [];
    const m = this.mode;
    let out: GestureAction[] = [];
    if (m.kind === 'pinch') {
      if (id === m.a || id === m.b) {
        // The other finger may go on panning; it never taps or drags.
        const rest = id === m.a ? m.b : m.a;
        this.mode = this.points.has(rest) ? { kind: 'pan', id: rest } : { kind: 'idle' };
      }
    } else if (m.kind !== 'idle' && m.id === id) {
      if (m.kind === 'pending' && !cancelled) out = [{ kind: 'tap', at: m.start }];
      if (m.kind === 'drag') out = [cancelled ? { kind: 'cancelDrag' } : { kind: 'dragEnd' }];
      this.mode = { kind: 'idle' };
    }
    if (this.points.size === 0) this.mode = { kind: 'idle' };
    return out;
  }
}

/** The viewport after a pan or pinch action; other actions leave it as it is. */
export function applyView(v: Viewport, a: GestureAction): Viewport {
  if (a.kind === 'pan') return pan(v, a.dx, a.dy);
  if (a.kind === 'pinch') return zoomAt(pan(v, a.dx, a.dy), a.at, a.factor);
  return v;
}

/** Hit radii of a finger, screen px (ADR-032): wider than the mouse's. */
export const TOUCH_HIT_PX = { wire: 12, part: 8, text: 12, pinMin: 9, pinMax: 16 } as const;
/** A pin's radius follows 2.5 mm on screen, between `pinMin` and `pinMax` px. */
const PIN_REACH = 250;

/**
 * Hit radii of a finger in sheet units at `scale` (screen px per hundredth of a mm). Zoomed
 * out, a pin keeps the mouse's 9 px: the body of a small part stays reachable; zoomed in it
 * grows to 16 px.
 */
export function touchRadii(scale: number): {
  pin: number;
  wire: number;
  part: number;
  text: number;
} {
  const pinPx = Math.min(Math.max(PIN_REACH * scale, TOUCH_HIT_PX.pinMin), TOUCH_HIT_PX.pinMax);
  return {
    pin: pinPx / scale,
    wire: TOUCH_HIT_PX.wire / scale,
    part: TOUCH_HIT_PX.part / scale,
    text: TOUCH_HIT_PX.text / scale,
  };
}

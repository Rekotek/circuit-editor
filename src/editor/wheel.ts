/** The fields of a WheelEvent the canvas reads. */
export interface WheelInput {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

/** What a wheel event does to the viewport: zoom around the cursor or pan. */
export type WheelAction =
  | { readonly kind: 'zoom'; readonly source: 'pinch' | 'mouse'; readonly factor: number }
  | { readonly kind: 'pan'; readonly dx: number; readonly dy: number };

/** Zoom per event of a wheel that reports whole notches. */
const NOTCH_ZOOM = 0.15;
/**
 * A mouse wheel on a Mac sends 2–6 accelerated events per notch (4, 40, 170, 220… px):
 * the zoom follows the delta, and the cap keeps a flicked notch near ×2.
 */
const MAC_WHEEL_ZOOM = 0.003;
const MAC_WHEEL_CAP = 60;

/**
 * A mouse wheel, not a two-finger scroll (ADR-039). On a Mac the author's recordings tell
 * them apart in Safari and Chrome alike: a trackpad sends whole deltas, a wheel — fractional
 * ones (macOS scales its notches) and never sideways. Elsewhere a wheel sends whole notches
 * of 100 px or so. A wheel reporting lines (deltaMode 1) is a mouse everywhere.
 */
function isMouseWheel(e: WheelInput, isMac: boolean): boolean {
  if (e.deltaMode === 1) return true;
  if (e.deltaX !== 0) return false;
  if (isMac) return !Number.isInteger(e.deltaY);
  return Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40;
}

export function wheelAction(e: WheelInput, isMac: boolean): WheelAction {
  if (e.ctrlKey || e.metaKey)
    return { kind: 'zoom', source: 'pinch', factor: Math.exp(-e.deltaY * 0.01) };
  if (isMouseWheel(e, isMac)) {
    const step =
      isMac && e.deltaMode === 0
        ? Math.min(Math.abs(e.deltaY), MAC_WHEEL_CAP) * MAC_WHEEL_ZOOM
        : NOTCH_ZOOM;
    return { kind: 'zoom', source: 'mouse', factor: Math.exp(-Math.sign(e.deltaY) * step) };
  }
  return { kind: 'pan', dx: -e.deltaX, dy: -e.deltaY };
}

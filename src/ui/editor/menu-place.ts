/** The context menu keeps this far (px) from the edges of the canvas. */
export const MENU_EDGE = 4;

/**
 * Where the context menu starts along one axis. `at` is where it would open: the pointer, or
 * `gap` px past a finger (ADR-032). With no room on that side it opens on the other side of
 * the pointer — the same gap away, so a finger's lift does not land on an item (ADR-048) —
 * and never leaves the canvas.
 */
export function menuStart(at: number, size: number, room: number, gap: number): number {
  if (at + size + MENU_EDGE <= room) return Math.max(MENU_EDGE, at);
  const flipped = at - 2 * gap - size;
  return Math.max(MENU_EDGE, Math.min(flipped, room - size - MENU_EDGE));
}

// Body of an IC or a module (CATALOG.md §1): a rectangle, pins grouped by side, names inside,
// physical numbers above the pin lines outside. Everything goes into `graphics`, so a document's
// snapshot keeps its look whatever happens to this generator later.
import type { PinDef, SymbolGraphic } from '../../src/model/symbol.ts';
import { lineWidth, type FontFace } from '../../src/text/index.ts';
import { bodyOutline } from './draw.ts';

export interface IcPin {
  /** Stable pin id: the physical number for ICs, the board marking for modules. */
  readonly id: string;
  /**
   * Name inside the body; `~` before a word — a bar over it. A name starting with `~` is an
   * inverse pin: it also gets a circle at the body edge (GOST 2.743, the author 2026-11-27).
   */
  readonly name: string;
  readonly number: string | null;
  readonly power?: boolean;
  readonly alt?: readonly string[];
}

export interface IcLayout {
  /** null — an empty row (a gap between groups). */
  readonly left: readonly (IcPin | null)[];
  readonly right: readonly (IcPin | null)[];
  readonly top: readonly IcPin[];
  readonly bottom: readonly IcPin[];
  /** Designator and marking below the body (a long module name does not fit beside the top pins). */
  readonly labelsBelow?: boolean;
  /** A thin divider across the body at this (empty) row: two sections in one body. */
  readonly dividerAtRow?: number;
  /**
   * The marking goes inside the body, along its long side, between the left and the right
   * names; the top pins are centred and the designator sits beyond the top right corner
   * (the author, 2026-11-23).
   */
  readonly markingInside?: boolean;
  /**
   * Pitch of the rows on the left and right sides; PITCH when absent. A wider one leaves room
   * for parts standing on neighbouring pins (an LED on every output; the author, 2026-12-10).
   */
  readonly rowPitch?: number;
  /**
   * Space between the top or bottom edge and the nearest row, instead of the room for the whole
   * width of the top and bottom names. Only for a body whose single top and bottom pins stand
   * on its middle line, clear of the row names at 0° and at 90° (the author, 2026-12-10).
   */
  readonly endPad?: number;
  /**
   * Y of the first row instead of the rows centred on the origin: a new version that loses a
   * row keeps the other rows where parts already stand on them.
   */
  readonly firstRow?: number;
  /** At least this half width: elements of one kind keep their pins in the same places. */
  readonly minHalfW?: number;
}

export interface IcBody {
  readonly graphics: SymbolGraphic[];
  readonly pins: PinDef[];
  readonly labels: {
    designator: { x: number; y: number };
    value: { x: number; y: number };
    valueInside?: boolean;
  };
  /** Half width of the rectangle and its top and bottom edges. */
  readonly halfW: number;
  readonly top: number;
  readonly bottom: number;
}

/** Pin pitch and pin length: a number above a pin line needs 5 mm between rows. */
export const PITCH = 500;
export const PIN_LENGTH = 500;
/** Em size the body is sized for (the default label size of a document). */
const NAME_SIZE = 350;
const NAME_PAD = 120;
const NUMBER_GAP = 70;
/** Radius of the inversion circle at the body edge. */
const BUBBLE = 100;
/** Free space between the longest left and right names. */
const MIDDLE_GAP = 300;
/** The same space when the marking runs down the middle of the body: its height and margins. */
const MARKING_GAP = 900;

const bare = (name: string): string => name.replaceAll('~', '');
const up = (v: number, step: number): number => Math.ceil(v / step) * step;

export function icBody(face: FontFace, layout: IcLayout): IcBody {
  const widest = (pins: readonly (IcPin | null)[]): number =>
    Math.max(
      0,
      ...pins.map((p) =>
        // An inverse pin's name stands off the circle by its radius (see `add`).
        p ? lineWidth(face, bare(p.name), NAME_SIZE) + (p.name.startsWith('~') ? BUBBLE : 0) : 0,
      ),
    );
  const rows = Math.max(layout.left.length, layout.right.length, 1);
  const rowPitch = layout.rowPitch ?? PITCH;
  // Names on the top and bottom stay horizontal: the pitch there holds the widest of them.
  const TOP_PITCH = Math.max(1000, up(widest([...layout.top, ...layout.bottom]) + 150, 250));
  const inside = layout.markingInside === true;
  const byNames =
    widest(layout.left) + widest(layout.right) + 2 * NAME_PAD + (inside ? MARKING_GAP : MIDDLE_GAP);
  // Top pins start at the left corner. One or two leave the right half of the top edge for the
  // labels; with more of them the labels go below the body.
  const labelsBelow = !inside && (layout.labelsBelow ?? layout.top.length > 2);
  const byTop = labelsBelow
    ? layout.top.length * TOP_PITCH + 500
    : inside
      ? (layout.top.length + 1) * TOP_PITCH
      : layout.top.length > 0
        ? (layout.top.length + 1) * TOP_PITCH
        : 0;
  const byBottom = (layout.bottom.length + 1) * TOP_PITCH;
  const halfW = Math.max(up(Math.max(byNames, byTop, byBottom) / 2, 250), layout.minHalfW ?? 750);
  // A name on the top or bottom stays horizontal, so on a part turned by 90° it runs along the
  // rows: the padding holds its whole width, or it would run into the first row's name.
  const pad = (pins: readonly IcPin[]): number =>
    layout.endPad !== undefined
      ? layout.endPad
      : pins.length > 0
        ? up(widest(pins) + 2 * NAME_PAD + 200, 250)
        : 500;
  const padTop = pad(layout.top);
  const padBottom = pad(layout.bottom);
  const height = padTop + (rows - 1) * rowPitch + padBottom;
  // Rows sit on the 2.5 mm grid; the rectangle may be off it by its paddings.
  const firstRow = layout.firstRow ?? -up(((rows - 1) * rowPitch) / 2, 250);
  const top = firstRow - padTop;
  const bottom = top + height;

  // The body outline goes first once the circles on its sides are known (see the end).
  const graphics: SymbolGraphic[] = [];
  const bubbles: { center: { x: number; y: number }; r: number }[] = [];
  const pins: PinDef[] = [];
  const add = (
    p: IcPin,
    at: { x: number; y: number },
    dir: PinDef['dir'],
    edge: { x: number; y: number },
  ): void => {
    const inward = { x: Math.sign(edge.x - at.x), y: Math.sign(edge.y - at.y) };
    const horizontal = inward.x !== 0;
    // The pin end stays put. The circle sits on the body edge, which cuts it in half (GOST 2.743,
    // the author 2026-11-27); the pin line reaches its outer side.
    const inverted = p.name.startsWith('~');
    const lineEnd = inverted
      ? { x: edge.x - inward.x * BUBBLE, y: edge.y - inward.y * BUBBLE }
      : edge;
    graphics.push({ kind: 'line', from: at, to: lineEnd, role: 'pin' });
    // As thick as the body, empty inside: the body outline breaks under it (the author,
    // 2026-11-27).
    if (inverted) {
      graphics.push({ kind: 'circle', center: edge, r: BUBBLE, role: 'thick', fill: false });
      bubbles.push({ center: edge, r: BUBBLE });
    }
    // The name of an inverse pin starts clear of the inner half of the circle.
    const namePad = inverted ? NAME_PAD + BUBBLE : NAME_PAD;
    graphics.push({
      kind: 'text',
      at: { x: edge.x + inward.x * namePad, y: edge.y + inward.y * namePad },
      text: p.name,
      side: horizontal ? (inward.x > 0 ? 'right' : 'left') : inward.y > 0 ? 'down' : 'up',
      small: false,
      // Side names turn with the part; the few names on the top and bottom stay horizontal.
      turns: horizontal,
    });
    if (p.number !== null) {
      // Over the visible part of the line, clear of the circle.
      const gap = inverted ? BUBBLE + 30 : NUMBER_GAP;
      const mid = { x: (at.x + lineEnd.x) / 2, y: (at.y + lineEnd.y) / 2 };
      graphics.push({
        kind: 'text',
        // Beside an inversion circle the number stands off a little more, clear of the circle.
        at: horizontal ? { x: mid.x, y: mid.y - gap } : { x: mid.x + gap, y: mid.y },
        text: p.number,
        side: horizontal ? 'up' : 'right',
        small: true,
        turns: false,
      });
    }
    pins.push({
      id: p.id,
      name: p.name,
      at,
      dir,
      number: p.number,
      power: p.power ?? false,
      alt: [...(p.alt ?? [])],
    });
  };
  layout.left.forEach((p, i) => {
    const y = firstRow + i * rowPitch;
    if (p) add(p, { x: -halfW - PIN_LENGTH, y }, 'left', { x: -halfW, y });
  });
  layout.right.forEach((p, i) => {
    const y = firstRow + i * rowPitch;
    if (p) add(p, { x: halfW + PIN_LENGTH, y }, 'right', { x: halfW, y });
  });
  // Centred like the bottom pins when the labels need no room beside them.
  const centreTop = inside;
  // Centred pins mirror each other about the middle line: an even count takes a pitch of whole
  // 5 mm, so the half pitch stays on the 2.5 mm grid (the author, 2026-11-26). The body width
  // still comes from TOP_PITCH.
  const centredPitch = (n: number): number => (n % 2 === 0 ? up(TOP_PITCH, 500) : TOP_PITCH);
  const centredStart = (n: number): number => -((n - 1) * centredPitch(n)) / 2;
  const topPitch = centreTop ? centredPitch(layout.top.length) : TOP_PITCH;
  const topStart = centreTop ? centredStart(layout.top.length) : -halfW + 500;
  layout.top.forEach((p, i) => {
    const x = topStart + i * topPitch;
    // The pin end is on the grid; the pin is as long as it takes to reach the edge.
    const y = -up(-(top - PIN_LENGTH), 250);
    add(p, { x, y }, 'up', { x, y: top });
  });
  layout.bottom.forEach((p, i) => {
    const x = centredStart(layout.bottom.length) + i * centredPitch(layout.bottom.length);
    const y = up(bottom + PIN_LENGTH, 250);
    add(p, { x, y }, 'down', { x, y: bottom });
  });
  if (layout.dividerAtRow !== undefined) {
    const y = firstRow + layout.dividerAtRow * rowPitch;
    graphics.push({ kind: 'line', from: { x: -halfW, y }, to: { x: halfW, y }, role: 'thin' });
  }
  // Designator and marking by the right half of the body, one over the other. The small
  // sideways step keeps them on two lines when the part is turned by 90°.
  const labelX = up(halfW / 2, 50);
  // Inside: halfway between the ends of the left and the right names, in the middle height.
  const leftEnd = -halfW + NAME_PAD + widest(layout.left);
  const rightEnd = halfW - NAME_PAD - widest(layout.right);
  graphics.unshift(
    ...bodyOutline({ x: -halfW, y: top, w: 2 * halfW, h: height }, bubbles, 'thick'),
  );
  return {
    graphics,
    pins,
    labels: inside
      ? {
          designator: { x: halfW + 250, y: top - 650 },
          value: { x: up((leftEnd + rightEnd) / 2, 50), y: up((top + bottom) / 2, 50) },
          valueInside: true,
        }
      : labelsBelow
        ? {
            // Centred beyond the right edge: a long module name stays clear of the ground pin's wire.
            designator: { x: halfW + 500, y: bottom + 150 },
            value: { x: halfW + 1000, y: bottom + 650 },
          }
        : {
            designator: { x: labelX - 250, y: top - 650 },
            value: { x: labelX + 250, y: top - 150 },
          },
    halfW,
    top,
    bottom,
  };
}

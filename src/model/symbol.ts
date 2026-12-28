import { z } from 'zod';
import { STROKE_ROLES } from './style.ts';

/**
 * Symbol definition (SPEC §5). Coordinates are integers in hundredths of a mm in the symbol's
 * own frame (Y down); the part placement maps them onto the sheet (ADR-002).
 */

/** Pins sit on the 2.5 mm grid (SPEC §4). */
export const GRID: number = 250;

const coord = z.int();
const point = z.object({ x: coord, y: coord });
const role = z.enum(STROKE_ROLES);

/** Dash pattern (on, off), hundredths of a mm; absent — a solid line. */
const dash = z.tuple([z.int().positive(), z.int().positive()]).optional();

const graphic = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('line'), from: point, to: point, role, dash }),
  z.object({
    kind: z.literal('polyline'),
    points: z.array(point).min(2),
    closed: z.boolean(),
    role,
    dash,
  }),
  z.object({
    kind: z.literal('circle'),
    center: point,
    r: z.int().positive(),
    role,
    fill: z.boolean(),
  }),
  z.object({
    kind: z.literal('rect'),
    x: coord,
    y: coord,
    w: z.int().positive(),
    h: z.int().positive(),
    role,
  }),
  /** A sign such as "+" or "−": its anchor turns with the part, the text stays upright, centred on it. */
  z.object({ kind: z.literal('sign'), at: point, text: z.string().min(1) }),
  /**
   * Fixed text of the symbol: a pin name or number, the marking of an IC. The anchor turns with
   * the part; `side` is where the text runs from the anchor in the symbol's frame. Text that ends
   * up running along the vertical axis is written vertically (bottom to top) when `turns` is set,
   * otherwise it stays horizontal, centred on the anchor. `~` before a word draws a bar over that
   * word (an inverted pin: `~OE`, `PB5 / ~RESET`). `small` — pin number size.
   */
  z.object({
    kind: z.literal('text'),
    at: point,
    text: z.string().min(1),
    side: z.enum(['left', 'right', 'up', 'down', 'center']),
    small: z.boolean(),
    turns: z.boolean(),
  }),
]);

const pin = z.object({
  id: z.string().min(1),
  name: z.string(),
  at: point,
  /** Direction from the symbol body towards the pin end. */
  dir: z.enum(['left', 'right', 'up', 'down']),
  number: z.string().nullable(),
  power: z.boolean(),
  /** Other names of the pin (another maker's name, alternate functions): search only, never drawn. */
  alt: z.array(z.string()).default([]),
});

export const symbolSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    version: z.int().positive(),
    name: z.object({ ru: z.string().min(1), lv: z.string().min(1) }),
    synonyms: z.array(z.string()),
    /** GOST 2.710 designator prefix; null — the symbol has no designator (ground). */
    prefix: z
      .string()
      .regex(/^[A-Z]+$/)
      .nullable(),
    defaultValue: z.string().nullable(),
    /** Net the pins belong to by name (ground → GND). */
    netName: z.string().nullable(),
    /** Net label: the part's value is the net name (power label, net label); empty = no net. */
    netFromValue: z.boolean().default(false),
    /**
     * The value is the marking of the part (NE555, Arduino Nano), not a value a pupil works out:
     * the pupil's variant prints it. The author can still drag it or clear it.
     */
    valueIsMarking: z.boolean().default(false),
    /**
     * One element of a multi-element IC (ADR-018): the chip it belongs to, its number in the
     * package (the `.n` of DD1.n), how many elements the package has, and its kind. Elements of
     * one kind have the same pin ids and swap for each other without breaking wires.
     */
    unit: z
      .object({
        chip: z.string().min(1),
        n: z.int().positive(),
        of: z.int().positive(),
        kind: z.string().min(1),
      })
      .optional(),
    approval: z.enum(['approved', 'pending']),
    gost: z.string(),
    source: z.string(),
    graphics: z.array(graphic),
    pins: z.array(pin).min(1),
    labels: z.object({
      designator: point.nullable(),
      value: point.nullable(),
      /**
       * The value (the marking of an IC) is written inside the body, centred on its anchor and
       * running along the symbol's Y axis: up the page while the body stands, level when the
       * part is turned (the author, 2026-11-23).
       */
      valueInside: z.boolean().optional(),
    }),
  })
  .superRefine((s, ctx) => {
    if (s.unit && (s.unit.n > s.unit.of || s.prefix === null)) {
      ctx.addIssue({ code: 'custom', message: 'bad element of a chip', path: ['unit'] });
    }
    const ids = new Set<string>();
    s.pins.forEach((p, i) => {
      if (ids.has(p.id))
        ctx.addIssue({ code: 'custom', message: `duplicate pin ${p.id}`, path: ['pins', i, 'id'] });
      ids.add(p.id);
      if (p.at.x % GRID !== 0 || p.at.y % GRID !== 0) {
        ctx.addIssue({
          code: 'custom',
          message: `pin ${p.id} is off the 2.5 mm grid`,
          path: ['pins', i, 'at'],
        });
      }
    });
  });

export type SymbolDef = z.infer<typeof symbolSchema>;
export type SymbolGraphic = SymbolDef['graphics'][number];
export type PinDef = SymbolDef['pins'][number];
export type PinDir = PinDef['dir'];
export type SymbolText = Extract<SymbolGraphic, { kind: 'text' }>;

export function parseSymbol(json: unknown): SymbolDef {
  return symbolSchema.parse(json);
}

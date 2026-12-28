// ICs of CATALOG.md §4. Pin numbers and names come from src/catalog/pinouts.json.
import type { FontFace } from '../../src/text/index.ts';
import pinouts from '../../src/catalog/pinouts.json' with { type: 'json' };
import type { PinDef, SymbolGraphic } from '../../src/model/symbol.ts';
import { poly, sign } from './draw.ts';
import { icBody, type IcLayout, type IcPin } from './ic.ts';
import type { SymbolJson } from './types.ts';

export type Chip = keyof typeof pinouts.chips;

/** Pins of a chip by physical number. */
function pinsOf(chip: Chip): (n: number) => IcPin {
  const list: readonly { number: number; name: string; alt?: readonly string[] }[] =
    pinouts.chips[chip].pins;
  return (n) => {
    const p = list.find((q) => q.number === n);
    if (!p) throw new Error(`${chip}: no pin ${n}`);
    const power = ['VCC', 'VDD', 'VS', 'GND', 'VSS'].includes(p.name);
    return { id: String(n), name: p.name, number: String(n), power, alt: p.alt ?? [] };
  };
}

interface ChipDef {
  readonly id: string;
  readonly chip: Chip;
  readonly ru: string;
  readonly lv: string;
  readonly prefix: 'DA' | 'DD';
  readonly synonyms: readonly string[];
  /** Physical numbers; 0 — an empty row. */
  readonly left: readonly number[];
  readonly right: readonly number[];
  readonly top: readonly number[];
  readonly bottom: readonly number[];
  readonly dividerAtRow?: number;
  /** Hysteresis sign in the body (CATALOG.md §4.6). */
  readonly hysteresis?: boolean;
  /** Marking inside the body, top pins centred (ic.ts). */
  readonly markingInside?: boolean;
  /** Pitch of the side rows when not the common 5 mm (ic.ts). */
  readonly rowPitch?: number;
  /** Space between the top or bottom edge and the nearest row when not the name's width (ic.ts). */
  readonly endPad?: number;
  /** Y of the first row when the rows are not centred on the origin (ic.ts). */
  readonly firstRow?: number;
  readonly version?: number;
  /** A changed symbol waits for the author again. */
  readonly pending?: boolean;
}

/**
 * Row pitch of the chips that drive a row of LEDs. An LED is 8 mm tall with its arrows (led.json:
 * y from -5.5 to +2.5 mm), so at the common 5 mm neighbours overlap. At 10 mm CD4017 would be
 * 145 mm tall and leave the landscape A5 sheet; at 7.5 mm it is 117.5 mm.
 */
const LED_ROW_PITCH = 750;

// NE556, CD4013 and CD40106 are drawn by elements (units.ts, ADR-018); their whole-body symbols
// of version 1 stay as frozen files for old schematics and are no longer generated.
const CHIPS: readonly ChipDef[] = [
  {
    id: 'ic-ne555',
    chip: 'NE555',
    // The astable layout; the monostable and bistable ones follow (the author, 2026-11-26).
    ru: 'NE555 таймер (мигалка)',
    lv: 'Taimeris NE555 (astabilais)',
    prefix: 'DA',
    synonyms: [
      '555',
      'таймер',
      'NE555',
      'мигалка',
      'генератор',
      'астабильный',
      'мультивибратор',
      'taimeris',
      'timer',
      'astable',
      'DA',
    ],
    // The author's layout (2026-11-22): RESET up beside the supply, as it usually goes there;
    // DIS, THRES, TRIG down the left side as the timing chain is drawn; CONT down beside ground;
    // only OUT on the right. Version 2 (the author, 2026-11-23): the marking inside the body,
    // VCC and RES centred on the top.
    // Tall: DIS at the top of the left side, THRES and TRIG at its bottom — a resistor fits
    // between pin 7 and pins 6, 2 right beside the timer, with no wires running round.
    left: [7, 0, 0, 0, 0, 6, 2],
    right: [0, 0, 0, 3],
    top: [8, 4],
    bottom: [1, 5],
    markingInside: true,
    // Version 3 (approved by the author, 2026-11-26): the pairs on the top and the bottom mirror
    // each other, ±7.5 mm. Version 4 (2026-11-27): a circle on ~RES (approved by the author, 2026-11-27). Version 5 (2026-11-27): the
    // circle sits on the body edge (GOST 2.743, the author).
    // Version 6 (2026-11-27): the circle as thick as the body, empty inside.
    // Version 7 (2026-12-10): the name starts with the marking (the author).
    version: 7,
  },

  {
    // Monostable (approved by the author, 2026-11-26): THRES and DIS are tied, so they stand side by side at
    // the top of the left side; TRIG, the input from a button, stands apart at the bottom.
    id: 'ic-ne555-mono',
    chip: 'NE555',
    ru: 'NE555 таймер (одновибратор)',
    lv: 'Taimeris NE555 (monostabilais)',
    prefix: 'DA',
    synonyms: [
      '555',
      'таймер',
      'NE555',
      'одновибратор',
      'моностабильный',
      'ждущий',
      'taimeris',
      'timer',
      'monostable',
      'DA',
    ],
    left: [7, 6, 0, 0, 0, 0, 2],
    right: [0, 0, 0, 3],
    top: [8, 4],
    bottom: [1, 5],
    markingInside: true,
    // Version 2 (2026-11-27): a circle on ~RES (approved by the author, 2026-11-27).
    // Version 3 (2026-11-27): the circle sits on the body edge (GOST 2.743, the author).
    // Version 4 (2026-11-27): the circle as thick as the body, empty inside.
    // Version 5 (2026-12-10): the name starts with the marking (the author).
    version: 5,
  },

  {
    // Bistable (approved by the author, 2026-11-26): TRIG sets and RES resets, both from buttons on the left;
    // THRES goes to ground beside GND and CONT; DIS is a second output beside OUT.
    id: 'ic-ne555-bistable',
    chip: 'NE555',
    ru: 'NE555 таймер (триггер)',
    lv: 'Taimeris NE555 (bistabilais)',
    prefix: 'DA',
    synonyms: [
      '555',
      'таймер',
      'NE555',
      'триггер',
      'бистабильный',
      'taimeris',
      'timer',
      'bistable',
      'DA',
    ],
    left: [2, 0, 0, 4],
    right: [3, 0, 0, 7],
    top: [8],
    bottom: [1, 6, 5],
    markingInside: true,
    // Version 2 (2026-11-27): a circle on ~RES (approved by the author, 2026-11-27).
    // Version 3 (2026-11-27): the circle sits on the body edge (GOST 2.743, the author).
    // Version 4 (2026-11-27): the circle as thick as the body, empty inside.
    // Version 5 (2026-12-10): the name starts with the marking (the author).
    version: 5,
  },

  {
    id: 'ic-cd4017',
    chip: 'CD4017',
    ru: 'CD4017 десятичный счётчик',
    lv: 'Decimālais skaitītājs CD4017',
    prefix: 'DD',
    synonyms: ['4017', 'счётчик', 'счетчик', 'бегущие огни', 'CD4017', 'skaitītājs', 'DD'],
    left: [14, 13, 0, 15],
    right: [3, 2, 4, 7, 10, 1, 5, 6, 9, 11, 12],
    top: [16],
    bottom: [8],
    markingInside: true,
    // Version 3 (2026-12-10): rows 7.5 mm apart, so LEDs on neighbouring outputs stay clear of
    // each other (the author: at 5 mm they stick together). The author chose 7.5 mm (2026-12-10).
    rowPitch: LED_ROW_PITCH,
    // Version 4 (2026-12-10): 7.5 mm instead of 12.5 mm between the top and bottom edges and the
    // nearest rows (the author: the chip took nearly the whole A5 sheet); no empty row before CO.
    // The rows keep the places of version 3, where LEDs already stand. Approved by the author.
    endPad: 750,
    firstRow: -4250,
    // Version 5 (2026-12-10): the name starts with the marking (the author).
    version: 5,
  },

  {
    id: 'ic-74hc595',
    chip: '74HC595',
    ru: '74HC595 сдвиговый регистр',
    lv: 'Bīdes reģistrs 74HC595',
    prefix: 'DD',
    synonyms: ['595', 'HC595', 'регистр', 'сдвиговый регистр', 'reģistrs', 'DD'],
    left: [14, 11, 12, 0, 10, 13],
    right: [15, 1, 2, 3, 4, 5, 6, 7, 9],
    top: [16],
    bottom: [8],
    markingInside: true,
    // Version 3 (2026-11-27): circles on ~SRCLR and ~OE (approved by the author, 2026-11-27).
    // Version 4 (2026-11-27): the circles sit on the body edge (GOST 2.743, the author).
    // Version 5 (2026-11-27): the circles as thick as the body, empty inside.
    // Version 6 (2026-12-10): rows 7.5 mm apart, as in CD4017.
    rowPitch: LED_ROW_PITCH,
    // Version 7 (2026-12-10): 7.5 mm to the nearest rows at the top and bottom and no empty row
    // before QH', as in CD4017; the rows keep the places of version 6. Approved by the author.
    endPad: 750,
    firstRow: -3500,
    // Version 8 (2026-12-10): the name starts with the marking (the author).
    version: 8,
  },

  {
    id: 'ic-attiny85',
    chip: 'ATtiny85',
    ru: 'Микроконтроллер ATtiny85',
    lv: 'Mikrokontrolleris ATtiny85',
    prefix: 'DD',
    synonyms: ['tiny85', 'тини', 'микроконтроллер', 'AVR', 'ATtiny', 'mikrokontrolleris', 'DD'],
    left: [1],
    right: [5, 6, 7, 2, 3],
    top: [8],
    bottom: [4],
    markingInside: true,
    version: 2,
  },
];

/**
 * Hysteresis sign (a Schmitt trigger) centred on (x, y): a loop taller than wide, 1.2 × 2.5 mm,
 * with short tails at the bottom left and the top right (the author, 2026-11-27).
 */
const LOOP_W = 120;
const LOOP_H = 250;
const TAIL = 50;
export const hysteresis = (x: number, y: number): SymbolGraphic[] => {
  const [l, r] = [x - LOOP_W / 2, x + LOOP_W / 2];
  const [t, b] = [y - LOOP_H / 2, y + LOOP_H / 2];
  return [
    poly(
      [
        [l - TAIL, b],
        [r, b],
        [r, t],
        [r + TAIL, t],
      ],
      false,
      'thin',
    ),
    poly(
      [
        [l, b],
        [l, t],
        [r, t],
      ],
      false,
      'thin',
    ),
  ];
};

export function chipSymbols(face: FontFace): SymbolJson[] {
  return [...rectChips(face), ...AMPLIFIERS.map(amplifier)];
}

function rectChips(face: FontFace): SymbolJson[] {
  return CHIPS.map((c) => {
    const pin = pinsOf(c.chip);
    const side = (ns: readonly number[]) => ns.map((n) => (n === 0 ? null : pin(n)));
    const layout: IcLayout = {
      left: side(c.left),
      right: side(c.right),
      top: c.top.map(pin),
      bottom: c.bottom.map(pin),
      ...(c.dividerAtRow === undefined ? {} : { dividerAtRow: c.dividerAtRow }),
      ...(c.markingInside ? { markingInside: true } : {}),
      ...(c.rowPitch === undefined ? {} : { rowPitch: c.rowPitch }),
      ...(c.endPad === undefined ? {} : { endPad: c.endPad }),
      ...(c.firstRow === undefined ? {} : { firstRow: c.firstRow }),
    };
    const body = icBody(face, layout);
    const count = pinouts.chips[c.chip].pins.length;
    if (body.pins.length !== count)
      throw new Error(`${c.id}: ${body.pins.length} of ${count} pins`);
    return {
      id: c.id,
      version: c.version ?? 1,
      name: { ru: c.ru, lv: c.lv },
      synonyms: [...c.synonyms],
      prefix: c.prefix,
      defaultValue: c.chip,
      netName: null,
      approval: c.pending ? 'pending' : 'approved',
      gost: 'ГОСТ 2.743 (упрощённо)',
      source: `docs/CATALOG.md §4; ${pinouts.chips[c.chip].source}`,
      graphics: c.hysteresis
        ? [...body.graphics, ...hysteresis(0, (body.top + body.bottom) / 2)]
        : body.graphics,
      pins: body.pins,
      labels: body.labels,
      valueIsMarking: true,
    };
  });
}

/**
 * An amplifier drawn as an op-amp: a big triangle pointing right, «−» and «+» inside at the
 * inverting and the non-inverting inputs, the output at the apex; the other pins stand on the
 * slopes, as in the TI application circuits (the author, 2026-11-28: «в квадратах LM386 не
 * рисуется»). Pin names are not drawn, only the signs and the physical numbers.
 */
interface AmplifierDef {
  readonly id: string;
  readonly chip: Chip;
  readonly ru: string;
  readonly lv: string;
  readonly synonyms: readonly string[];
  /** Physical numbers left off the drawing: the circuit keeps them unconnected (ADR-035). */
  readonly omit: readonly number[];
  readonly version: number;
  readonly pending?: boolean;
}

const LM386_SYNONYMS = [
  '386',
  'LM386',
  'усилитель',
  'УНЧ',
  'звук',
  'динамик',
  'операционный',
  'pastiprinātājs',
  'amplifier',
  'DA',
];

const AMPLIFIERS: readonly AmplifierDef[] = [
  {
    // Gain 20…200 (TI SNAS545D, fig. 9-3, 9-5): a capacitor, or a resistor and a capacitor,
    // from GAIN 1 to GAIN 8 — both on the top slope, side by side.
    id: 'ic-lm386',
    chip: 'LM386',
    ru: 'LM386 усилитель (усиление до 200)',
    lv: 'Pastiprinātājs LM386 (pastiprinājums līdz 200)',
    synonyms: LM386_SYNONYMS,
    omit: [],
    // Version 1 was never released: a rectangle, redrawn as a triangle before the merge.
    // Approved by the author, 2026-11-28. Version 2 (2026-12-10): the name starts with the marking (the author).
    version: 2,
  },
  {
    // Gain 20 (TI SNAS545D, fig. 9-1): GAIN 1 and 8 stay unconnected (the author, 2026-11-28).
    id: 'ic-lm386-20',
    chip: 'LM386',
    ru: 'LM386 усилитель (усиление 20)',
    lv: 'Pastiprinātājs LM386 (pastiprinājums 20)',
    synonyms: LM386_SYNONYMS,
    omit: [1, 8],
    // Approved by the author, 2026-11-28. Version 2 (2026-12-10): the name starts with the marking (the author).
    version: 2,
  },
];

/** Half height of the triangle's left side and its half length along the axis. */
const TRI = 1750;
const AMP_PIN = 500;
const AMP_NUMBER_GAP = 70;
/** Where each pin of the LM386 stands: a side and a place along it (TI fig. 9-1…9-5). */
const LM386_PLACES: Record<number, { side: 'in' | 'out' | 'top' | 'bottom'; at: number }> = {
  2: { side: 'in', at: -500 },
  3: { side: 'in', at: 500 },
  5: { side: 'out', at: 0 },
  6: { side: 'top', at: -750 },
  1: { side: 'top', at: 0 },
  8: { side: 'top', at: 750 },
  4: { side: 'bottom', at: -750 },
  7: { side: 'bottom', at: 750 },
};

function amplifier(a: AmplifierDef): SymbolJson {
  const pin = pinsOf(a.chip);
  const graphics: SymbolGraphic[] = [
    poly(
      [
        [-TRI, -TRI],
        [TRI, 0],
        [-TRI, TRI],
      ],
      true,
      'thick',
    ),
  ];
  const pins: PinDef[] = [];
  // The slopes: |y| = (TRI − x) / 2 at x.
  const slope = (x: number): number => (TRI - x) / 2;
  const numbers = pinouts.chips[a.chip].pins
    .map((p) => p.number)
    .filter((n) => !a.omit.includes(n));
  for (const n of numbers.sort((x, y) => x - y)) {
    const place = LM386_PLACES[n];
    if (!place) throw new Error(`${a.id}: no place for pin ${n}`);
    const p = pin(n);
    let at: { x: number; y: number };
    let edge: { x: number; y: number };
    let dir: PinDef['dir'];
    if (place.side === 'in') {
      edge = { x: -TRI, y: place.at };
      at = { x: -TRI - AMP_PIN, y: place.at };
      dir = 'left';
    } else if (place.side === 'out') {
      edge = { x: TRI, y: 0 };
      at = { x: TRI + AMP_PIN, y: 0 };
      dir = 'right';
    } else {
      const up = place.side === 'top' ? -1 : 1;
      edge = { x: place.at, y: up * slope(place.at) };
      // Pin ends of one side in a row, on the grid, clear of the triangle's corner.
      at = { x: place.at, y: up * (TRI + AMP_PIN - 250) };
      dir = place.side === 'top' ? 'up' : 'down';
    }
    graphics.push({ kind: 'line', from: at, to: edge, role: 'pin' });
    const horizontal = dir === 'left' || dir === 'right';
    graphics.push({
      kind: 'text',
      at: horizontal
        ? { x: dir === 'left' ? at.x + 250 : at.x - 250, y: at.y - AMP_NUMBER_GAP }
        : { x: at.x + AMP_NUMBER_GAP, y: dir === 'up' ? at.y + 250 : at.y - 250 },
      text: p.number ?? '',
      side: horizontal ? 'up' : 'right',
      small: true,
      turns: false,
    });
    pins.push({
      id: p.id,
      name: p.name,
      at,
      dir,
      number: p.number,
      power: p.power ?? false,
      alt: [...(p.alt ?? [])],
    });
  }
  // The inverting and the non-inverting inputs (GOST 2.759: «−» and «+» by the inputs).
  graphics.push(sign(-TRI + 250, -500, '−'), sign(-TRI + 250, 500, '+'));
  return {
    id: a.id,
    version: a.version,
    name: { ru: a.ru, lv: a.lv },
    synonyms: [...a.synonyms],
    prefix: 'DA',
    defaultValue: a.chip,
    netName: null,
    approval: a.pending ? 'pending' : 'approved',
    gost: 'ГОСТ 2.759 (треугольник — по выбору автора)',
    source: `docs/CATALOG.md §4; ${pinouts.chips[a.chip].source}`,
    graphics,
    pins,
    // The marking level in the middle of the triangle, as TI writes it, its cap top on the axis
    // whichever way the part turns; the designator beyond the top slope by the apex, clear of
    // GAIN 8.
    labels: { designator: { x: 1250, y: -750 }, value: { x: 0, y: 0 } },
    valueIsMarking: true,
  };
}

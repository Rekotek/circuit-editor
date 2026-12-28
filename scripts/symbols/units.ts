// Elements of multi-element ICs (ADR-018): every element is its own symbol, numbered DD1.1,
// DD1.2… on the schematic. Pin numbers and names come from src/catalog/pinouts.json; the pin id is
// the function (`d`, `q`, `vcc`), the same in every element of one kind, so an element can turn
// into its sibling without breaking wires.
import pinouts from '../../src/catalog/pinouts.json' with { type: 'json' };
import type { PinDef, SymbolGraphic } from '../../src/model/symbol.ts';
import type { FontFace } from '../../src/text/index.ts';
import { hysteresis, type Chip } from './chips.ts';
import { bodyOutline } from './draw.ts';
import { icBody, PIN_LENGTH, type IcBody, type IcPin } from './ic.ts';
import type { SymbolJson } from './types.ts';

/** A pin of an element: its id and the physical number in the package. */
type Pin = readonly [id: string, number: number];

/** An element drawn as an IC body (CATALOG.md §1): names inside, numbers by the pin lines. */
interface BodyUnit {
  readonly draw: 'body';
  readonly left: readonly (Pin | null)[];
  readonly right: readonly (Pin | null)[];
  readonly top: readonly Pin[];
  readonly bottom: readonly Pin[];
  /** The marking inside the body, top pins centred (ic.ts). */
  readonly markingInside?: boolean;
  /** Supply pins (VDD up, VSS down) on the first element only (the author, 2026-11-23). */
  readonly supply?: readonly [Pin, Pin];
  /** The same width for every element of a kind, with or without the supply pins. */
  readonly minHalfW?: number;
  readonly version?: number;
  /** A changed symbol waits for the author again. */
  readonly pending?: boolean;
}

/** A logic gate with one input and one output (GOST 2.743): a square with its function mark. */
interface GateUnit {
  readonly draw: 'inverter';
  readonly input: Pin;
  readonly output: Pin;
  /** Supply pins (VDD up, VSS down) on the first element only (the author, 2026-11-23). */
  readonly supply?: readonly [Pin, Pin];
  readonly version: number;
}

interface UnitKind {
  readonly kind: string;
  readonly ru: string;
  readonly lv: string;
  readonly synonyms: readonly string[];
  /**
   * The marking is printed only where it fits inside the body; otherwise it is left to the parts
   * list, «DD1 — CD4013» (the author, 2026-11-23). CD4013 writes it inside, in place of the
   * former «T» mark (the author, 2026-11-27).
   */
  readonly marking: boolean;
  readonly units: readonly (BodyUnit | GateUnit)[];
}

interface UnitChip {
  /** Symbol id stem: `ic-cd4013` → ic-cd4013-1, ic-cd4013-2. */
  readonly id: string;
  readonly chip: Chip;
  readonly prefix: 'DA' | 'DD';
  readonly synonyms: readonly string[];
  /** In package order: element numbers run through the kinds one after another. */
  readonly kinds: readonly UnitKind[];
}

const timer = (
  dis: number,
  thres: number,
  cont: number,
  res: number,
  out: number,
  trig: number,
): BodyUnit => ({
  // The layout of NE555 (CATALOG.md §4.1), supply on both halves (the author, 2026-11-23).
  draw: 'body',
  markingInside: true,
  // Version 2 (2026-11-26): the pairs on the top and the bottom mirror each other about the
  // middle line, ±7.5 mm. Approved by the author, 2026-11-26. Version 3 (2026-11-27): a circle
  // on ~RES. Version 4 (2026-11-27): the circle sits on the body edge (GOST 2.743, the author).
  // Version 5 (2026-11-27): the circle as thick as the body, empty inside.
  // Version 6 (2026-12-10): the name starts with the marking (the author).
  version: 6,
  left: [['dis', dis], null, null, null, null, ['thres', thres], ['trig', trig]],
  right: [null, null, null, ['out', out]],
  top: [
    ['vcc', 14],
    ['res', res],
  ],
  bottom: [
    ['gnd', 7],
    ['cont', cont],
  ],
});

/** A monostable half: DIS and THRES side by side, TRIG apart (CATALOG.md §4.1, ic-ne555-mono). */
const timerMono = (
  dis: number,
  thres: number,
  cont: number,
  res: number,
  out: number,
  trig: number,
): BodyUnit => ({
  draw: 'body',
  // Version 2 (2026-11-27): a circle on ~RES (approved by the author, 2026-11-27).
  // Version 3 (2026-11-27): the circle sits on the body edge (GOST 2.743, the author).
  // Version 4 (2026-11-27): the circle as thick as the body, empty inside.
  // Version 5 (2026-12-10): the name starts with the marking (the author).
  version: 5,
  markingInside: true,
  left: [['dis', dis], ['thres', thres], null, null, null, null, ['trig', trig]],
  right: [null, null, null, ['out', out]],
  top: [
    ['vcc', 14],
    ['res', res],
  ],
  bottom: [
    ['gnd', 7],
    ['cont', cont],
  ],
});

/** A bistable half: TRIG and RES from buttons, THRES to ground (CATALOG.md §4.1, ic-ne555-bistable). */
const timerBistable = (
  dis: number,
  thres: number,
  cont: number,
  res: number,
  out: number,
  trig: number,
): BodyUnit => ({
  draw: 'body',
  // Version 2 (2026-11-27): a circle on ~RES (approved by the author, 2026-11-27).
  // Version 3 (2026-11-27): the circle sits on the body edge (GOST 2.743, the author).
  // Version 4 (2026-11-27): the circle as thick as the body, empty inside.
  // Version 5 (2026-12-10): the name starts with the marking (the author).
  version: 5,
  markingInside: true,
  left: [['trig', trig], null, null, ['res', res]],
  right: [['out', out], null, null, ['dis', dis]],
  top: [['vcc', 14]],
  bottom: [
    ['gnd', 7],
    ['thres', thres],
    ['cont', cont],
  ],
});

/** The supply of a logic package goes on its first element: VDD 14, VSS 7. */
const SUPPLY: readonly [Pin, Pin] = [
  ['vdd', 14],
  ['vss', 7],
];

const flipFlop = (
  set: number,
  d: number,
  clk: number,
  reset: number,
  q: number,
  nq: number,
  supply?: readonly [Pin, Pin],
) =>
  ({
    draw: 'body',
    // Version 3 of the first element and version 2 of the second (approved by the author,
    // 2026-11-27): no «T» mark, the marking inside the body instead, a circle on ~Q beside the
    // bar. Before that, version 2 of the first element centred VDD above VSS (2026-11-26).
    // Versions 4 and 3 (2026-11-27): the circle sits on the body edge (GOST 2.743, the author).
    // Versions 5 and 4 (2026-11-27): the circle as thick as the body, empty inside.
    // Versions 6 and 5 (2026-12-10): the name starts with the marking (the author).
    ...(supply ? { supply, version: 6 } : { version: 5 }),
    markingInside: true,
    minHalfW: 1000,
    left: [
      ['set', set],
      ['d', d],
      ['clk', clk],
      ['reset', reset],
    ],
    right: [['q', q], null, null, ['nq', nq]],
    top: [],
    bottom: [],
  }) satisfies BodyUnit;

const inverter = (a: number, y: number, supply?: readonly [Pin, Pin]): GateUnit => ({
  draw: 'inverter',
  input: ['a', a],
  output: ['y', y],
  ...(supply ? { supply } : {}),
  // Version 2 (2026-11-27): the inversion circle sits on the side of the square, which cuts it
  // in half (GOST 2.743, the author). Version 3 (2026-11-27): the circle as thick as the body,
  // empty inside; the hysteresis loop taller than wide. Version 4 (2026-12-10): the name starts
  // with the marking (the author).
  version: 4,
});

export const UNIT_CHIPS: readonly UnitChip[] = [
  {
    id: 'ic-ne556',
    chip: 'NE556',
    prefix: 'DA',
    synonyms: ['556', 'таймер', 'сдвоенный таймер', 'NE556', 'taimeris', 'timer', 'DA'],
    kinds: [
      {
        kind: 'timer',
        ru: 'NE556 таймер (половина, мигалка)',
        lv: 'Taimeris NE556 (puse, astabilais)',
        synonyms: ['половина', 'мигалка', 'генератор', 'астабильный', 'мультивибратор', 'astable'],
        marking: true,
        units: [timer(1, 2, 3, 4, 5, 6), timer(13, 12, 11, 10, 9, 8)],
      },
    ],
  },
  // The NE556 halves in the other modes of NE555 (the author, 2026-11-26). Their own id stems,
  // the same chip: a monostable half takes a free element of any DA package of NE556.
  {
    id: 'ic-ne556-mono',
    chip: 'NE556',
    prefix: 'DA',
    synonyms: ['556', 'таймер', 'сдвоенный таймер', 'NE556', 'taimeris', 'timer', 'DA'],
    kinds: [
      {
        kind: 'timer-mono',
        ru: 'NE556 таймер (половина, одновибратор)',
        lv: 'Taimeris NE556 (puse, monostabilais)',
        synonyms: ['половина', 'одновибратор', 'моностабильный', 'ждущий', 'monostable'],
        marking: true,
        units: [timerMono(1, 2, 3, 4, 5, 6), timerMono(13, 12, 11, 10, 9, 8)],
      },
    ],
  },
  {
    id: 'ic-ne556-bistable',
    chip: 'NE556',
    prefix: 'DA',
    synonyms: ['556', 'таймер', 'сдвоенный таймер', 'NE556', 'taimeris', 'timer', 'DA'],
    kinds: [
      {
        kind: 'timer-bistable',
        ru: 'NE556 таймер (половина, триггер)',
        lv: 'Taimeris NE556 (puse, bistabilais)',
        synonyms: ['половина', 'триггер', 'бистабильный', 'bistable'],
        marking: true,
        units: [timerBistable(1, 2, 3, 4, 5, 6), timerBistable(13, 12, 11, 10, 9, 8)],
      },
    ],
  },
  {
    id: 'ic-cd4013',
    chip: 'CD4013',
    prefix: 'DD',
    synonyms: ['4013', 'CD4013', 'DD'],
    kinds: [
      {
        kind: 'flip-flop',
        ru: 'CD4013 D-триггер',
        lv: 'D trigeris CD4013',
        synonyms: ['триггер', 'D-триггер', 'trigeris'],
        marking: true,
        units: [flipFlop(6, 5, 3, 4, 1, 2, SUPPLY), flipFlop(8, 9, 11, 10, 13, 12)],
      },
    ],
  },
  {
    id: 'ic-cd40106',
    chip: 'CD40106',
    prefix: 'DD',
    synonyms: ['40106', 'CD40106', 'DD'],
    kinds: [
      {
        kind: 'inverter',
        ru: 'CD40106 инвертор-триггер Шмитта',
        lv: 'Šmita invertors CD40106',
        synonyms: ['инвертор', 'триггер Шмитта', 'Шмитт', 'invertors', 'НЕ'],
        marking: false,
        units: [
          inverter(1, 2, SUPPLY),
          inverter(3, 4),
          inverter(5, 6),
          inverter(9, 8),
          inverter(11, 10),
          inverter(13, 12),
        ],
      },
    ],
  },
];

/** Pin of the chip by physical number, with the element's own pin id. */
function pinOf(chip: Chip, [id, n]: Pin): IcPin {
  const list: readonly { number: number; name: string; alt?: readonly string[] }[] =
    pinouts.chips[chip].pins;
  const p = list.find((q) => q.number === n);
  if (!p) throw new Error(`${chip}: no pin ${n}`);
  return { id, name: p.name, number: String(n), power: POWER_IDS.has(id), alt: p.alt ?? [] };
}

const POWER_IDS = new Set(['vcc', 'gnd', 'vdd', 'vss']);

interface Drawn {
  readonly graphics: SymbolGraphic[];
  readonly pins: PinDef[];
  readonly labels: IcBody['labels'];
}

function drawBody(face: FontFace, chip: Chip, u: BodyUnit): Drawn {
  const pin = (p: Pin): IcPin => pinOf(chip, p);
  const body = icBody(face, {
    left: u.left.map((p) => (p ? pin(p) : null)),
    right: u.right.map((p) => (p ? pin(p) : null)),
    top: u.supply ? [pin(u.supply[0])] : u.top.map(pin),
    bottom: u.supply ? [pin(u.supply[1])] : u.bottom.map(pin),
    ...(u.markingInside ? { markingInside: true } : {}),
    ...(u.minHalfW === undefined ? {} : { minHalfW: u.minHalfW }),
  });
  return { graphics: body.graphics, pins: body.pins, labels: body.labels };
}

/** Half side of the gate's square and the radius of the inversion circle. */
const GATE = 500;
const BUBBLE = 100;
const NUMBER_GAP = 70;

/**
 * Half height of the first inverter, which also carries the supply names: tall enough that
 * VDD and VSS, which stay level, clear the function mark when the part is turned.
 */
const GATE_SUPPLY = 1250;

function drawInverter(chip: Chip, u: GateUnit): Drawn {
  const a = pinOf(chip, u.input);
  const y = pinOf(chip, u.output);
  const half = u.supply ? GATE_SUPPLY : GATE;
  const inEnd = -GATE - PIN_LENGTH;
  const outEnd = GATE + PIN_LENGTH;
  const number = (x: number, text: string): SymbolGraphic => ({
    kind: 'text',
    at: { x, y: -NUMBER_GAP },
    text,
    side: 'up',
    small: true,
    turns: false,
  });
  const bubble = { center: { x: GATE, y: 0 }, r: BUBBLE };
  const graphics: SymbolGraphic[] = [
    // The circle is as thick as the body and empty inside (the author, 2026-11-27).
    ...bodyOutline({ x: -GATE, y: -half, w: 2 * GATE, h: 2 * half }, [bubble], 'thick'),
    {
      kind: 'text',
      at: { x: 0, y: -200 },
      text: '1',
      side: 'center',
      small: false,
      turns: false,
    },
    ...hysteresis(0, 200),
    { kind: 'line', from: { x: inEnd, y: 0 }, to: { x: -GATE, y: 0 }, role: 'pin' },
    { kind: 'circle', ...bubble, role: 'thick', fill: false },
    { kind: 'line', from: { x: outEnd, y: 0 }, to: { x: GATE + BUBBLE, y: 0 }, role: 'pin' },
    number((inEnd - GATE) / 2, a.number ?? ''),
    number((outEnd + GATE + BUBBLE) / 2, y.number ?? ''),
  ];
  const pinDef = (p: IcPin, x: number, dir: PinDef['dir']): PinDef => ({
    id: p.id,
    name: p.name,
    at: { x, y: 0 },
    dir,
    number: p.number,
    power: false,
    alt: [...(p.alt ?? [])],
  });
  const pins = [pinDef(a, inEnd, 'left'), pinDef(y, outEnd, 'right')];
  if (u.supply) {
    const end = half + PIN_LENGTH;
    const [vdd, vss] = u.supply.map((p) => pinOf(chip, p)) as [IcPin, IcPin];
    const name = (at: number, text: string, side: 'down' | 'up'): SymbolGraphic => ({
      kind: 'text',
      at: { x: 0, y: at },
      text,
      side,
      small: false,
      turns: false,
    });
    const number = (at: number, text: string): SymbolGraphic => ({
      kind: 'text',
      at: { x: NUMBER_GAP, y: at },
      text,
      side: 'right',
      small: true,
      turns: false,
    });
    graphics.push(
      { kind: 'line', from: { x: 0, y: -end }, to: { x: 0, y: -half }, role: 'pin' },
      { kind: 'line', from: { x: 0, y: end }, to: { x: 0, y: half }, role: 'pin' },
      name(-half + 120, vdd.name, 'down'),
      name(half - 120, vss.name, 'up'),
      number(-(end + half) / 2, vdd.number ?? ''),
      number((end + half) / 2, vss.number ?? ''),
    );
    const supplyPin = (p: IcPin, at: number, dir: PinDef['dir']): PinDef => ({
      id: p.id,
      name: p.name,
      at: { x: 0, y: at },
      dir,
      number: p.number,
      power: true,
      alt: [...(p.alt ?? [])],
    });
    pins.push(supplyPin(vdd, -end, 'up'), supplyPin(vss, end, 'down'));
  }
  return {
    graphics,
    pins,
    // Beside the top right corner: the supply pin takes the middle above the body.
    labels: u.supply
      ? { designator: { x: GATE + 500, y: -half - 250 }, value: { x: 0, y: half + 600 } }
      : { designator: { x: 0, y: -GATE - 250 }, value: { x: 0, y: GATE + 600 } },
  };
}

export function unitSymbols(face: FontFace): SymbolJson[] {
  return UNIT_CHIPS.flatMap((c) => {
    const of = c.kinds.reduce((s, k) => s + k.units.length, 0);
    let n = 0;
    return c.kinds.flatMap((k) =>
      k.units.map((u): SymbolJson => {
        n += 1;
        const drawn = u.draw === 'body' ? drawBody(face, c.chip, u) : drawInverter(c.chip, u);
        const { ru, lv } = k;
        return {
          id: `${c.id}-${n}`,
          version: u.version ?? 1,
          name: { ru, lv },
          synonyms: [...c.synonyms, ...k.synonyms],
          prefix: c.prefix,
          defaultValue: c.chip,
          netName: null,
          unit: { chip: c.chip, n, of, kind: k.kind },
          approval: u.draw === 'body' && u.pending ? 'pending' : 'approved',
          gost: 'ГОСТ 2.743 (упрощённо)',
          source: `docs/CATALOG.md §4; ${pinouts.chips[c.chip].source}`,
          graphics: drawn.graphics,
          pins: drawn.pins,
          labels: k.marking ? drawn.labels : { designator: drawn.labels.designator, value: null },
          valueIsMarking: true,
        };
      }),
    );
  });
}

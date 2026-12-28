import { CATALOG } from '../catalog/index.ts';
import {
  newDocument,
  NO_LABEL_OFFSETS,
  PLAIN_TEXT,
  type Doc,
  type Part,
  type Wire,
} from '../model/document.ts';

const symbols = Object.fromEntries(CATALOG.map((s) => [s.id, s]));

function part(
  id: string,
  symbol: string,
  x: number,
  y: number,
  designator: string | null,
  value = '',
): Part {
  return {
    id,
    symbol,
    x,
    y,
    rotation: 0,
    mirror: false,
    designator,
    value,
    labels: NO_LABEL_OFFSETS,
  };
}

/**
 * The stage 1 circuit, built by hand: battery GB1 → switch SA1 → lamp HL1 → back to GB1, ground on GB1 "−".
 * Pins: GB1 + (4000, 7500), − (6000, 7500); SA1 1 (9250, 5000), 2 (10750, 5000);
 * HL1 1 (14000, 7500), 2 (16000, 7500); ground (7500, 9250), above the bottom wire at y = 11000.
 */
export function circuitDoc(): Doc {
  return {
    ...newDocument(),
    symbols,
    parts: [
      part('gb1', 'battery-pack', 5000, 7500, 'GB1', '4,5 В'),
      part('sa1', 'switch-spst', 10000, 5000, 'SA1'),
      part('hl1', 'lamp', 15000, 7500, 'HL1'),
      part('gnd1', 'ground', 7500, 9250, null),
    ],
    wires: [
      {
        id: 'w1',
        a: { kind: 'pin', part: 'gb1', pin: '+' },
        b: { kind: 'pin', part: 'sa1', pin: '1' },
        bends: [{ x: 4000, y: 5000 }],
      },
      {
        id: 'w2',
        a: { kind: 'pin', part: 'sa1', pin: '2' },
        b: { kind: 'pin', part: 'hl1', pin: '1' },
        bends: [{ x: 14000, y: 5000 }],
      },
      {
        id: 'w3',
        a: { kind: 'pin', part: 'hl1', pin: '2' },
        b: { kind: 'pin', part: 'gb1', pin: '-' },
        bends: [
          { x: 16000, y: 11000 },
          { x: 6000, y: 11000 },
        ],
      },
      {
        id: 'w4',
        a: { kind: 'pin', part: 'gb1', pin: '-' },
        b: { kind: 'pin', part: 'gnd1', pin: 'gnd' },
        bends: [{ x: 7500, y: 7500 }],
      },
    ],
  };
}

export const CIRCUIT_NETS = [
  ['gb1:+', 'sa1:1'],
  ['gb1:-', 'gnd1:gnd', 'hl1:2'],
  ['hl1:1', 'sa1:2'],
];

/** The circuit plus a hand-made junction of degree 3 (stage 1 commands cannot create nodes). */
export function circuitWithNode(): Doc {
  const doc = circuitDoc();
  // Split w3 at (11000, 11000) with a node, and add a third branch from the node to a free end.
  return {
    ...doc,
    nodes: [{ id: 'n1', at: { x: 11000, y: 11000 } }],
    wires: [
      ...doc.wires.filter((w) => w.id !== 'w3'),
      {
        id: 'w3a',
        a: { kind: 'pin', part: 'hl1', pin: '2' },
        b: { kind: 'node', node: 'n1' },
        bends: [{ x: 16000, y: 11000 }],
      },
      {
        id: 'w3b',
        a: { kind: 'node', node: 'n1' },
        b: { kind: 'pin', part: 'gb1', pin: '-' },
        bends: [{ x: 6000, y: 11000 }],
      },
      {
        id: 'w5',
        a: { kind: 'node', node: 'n1' },
        b: { kind: 'free', at: { x: 11000, y: 13000 } },
        bends: [],
      },
    ],
  };
}

/**
 * Stage 2 demo card: every stage 2 symbol, a T-branch with a node, net labels, a title,
 * a text block and the parts list. Built by hand like the stage 1 circuit.
 */
export function stage2Doc(): Doc {
  const p = (
    id: string,
    symbol: string,
    x: number,
    y: number,
    designator: string | null,
    value: string,
    rotation: Part['rotation'] = 0,
  ): Part => ({ ...part(id, symbol, x, y, designator, value), rotation });
  const pin = (partId: string, pinId: string) => ({
    kind: 'pin' as const,
    part: partId,
    pin: pinId,
  });
  const node = (id: string) => ({ kind: 'node' as const, node: id });
  return {
    ...newDocument(),
    title: 'Светодиод с транзистором',
    subtitle: 'Занятие 5',
    symbols,
    parts: [
      p('vcc', 'power-label', 5000, 3750, null, '+5V'),
      p('r1', 'resistor', 5000, 5500, 'R1', '220', 90),
      p('hl1', 'led', 5000, 7750, 'HL1', '', 90),
      p('vt1', 'npn', 4750, 10000, 'VT1', '2N2222'),
      p('r2', 'resistor', 2500, 10000, 'R2', '10к'),
      p('in', 'net-label', 1250, 10000, null, 'IN'),
      p('gnd1', 'ground', 5000, 11500, null, ''),
      p('c1', 'cap-electrolytic', 8000, 7500, 'C1', '100мк', 90),
      p('c2', 'cap', 10500, 7500, 'C2', '100н', 90),
      p('vd1', 'diode-1n4007', 13000, 7500, 'VD1', '1N4007', 270),
      p('gnd2', 'ground', 8000, 11500, null, ''),
    ],
    nodes: [
      { id: 'n1', at: { x: 8000, y: 4500 } },
      { id: 'n2', at: { x: 10500, y: 4500 } },
      { id: 'n3', at: { x: 8000, y: 10500 } },
      { id: 'n4', at: { x: 10500, y: 10500 } },
    ],
    wires: [
      { id: 'a1', a: pin('vcc', 'p'), b: pin('r1', '1'), bends: [] },
      { id: 'a2', a: pin('r1', '2'), b: pin('hl1', 'A'), bends: [] },
      { id: 'a3', a: pin('hl1', 'K'), b: pin('vt1', 'C'), bends: [] },
      { id: 'a4', a: pin('vt1', 'E'), b: pin('gnd1', 'gnd'), bends: [] },
      { id: 'a5', a: pin('r2', '2'), b: pin('vt1', 'B'), bends: [] },
      { id: 'a6', a: pin('in', 'p'), b: pin('r2', '1'), bends: [] },
      // Supply rail to the right, with T-branches to the capacitors and the diode.
      { id: 'b1', a: pin('r1', '1'), b: node('n1'), bends: [] },
      { id: 'b2', a: node('n1'), b: node('n2'), bends: [] },
      { id: 'b3', a: node('n2'), b: pin('vd1', 'K'), bends: [{ x: 13000, y: 4500 }] },
      { id: 'b4', a: node('n1'), b: pin('c1', '+'), bends: [] },
      { id: 'b5', a: node('n2'), b: pin('c2', '1'), bends: [] },
      { id: 'b6', a: pin('c1', '-'), b: node('n3'), bends: [] },
      { id: 'b7', a: pin('c2', '2'), b: node('n4'), bends: [] },
      { id: 'b8', a: node('n3'), b: node('n4'), bends: [] },
      { id: 'b9', a: node('n4'), b: pin('vd1', 'A'), bends: [{ x: 13000, y: 10500 }] },
      { id: 'b10', a: node('n3'), b: pin('gnd2', 'gnd'), bends: [] },
    ],
    texts: [
      {
        id: 't1',
        x: 14500,
        y: 5000,
        w: 5500,
        h: 3500,
        text: 'Как работает эта схема?\nЧто изменится, если R1 заменить на 1 кΩ?',
        ...PLAIN_TEXT,
      },
    ],
    bom: {
      visible: true,
      x: 14500,
      y: 9000,
      w: 5500,
      manual: [{ id: 'm1', name: 'Провода', value: '6 шт.' }],
      order: [],
    },
  };
}

/** The stage 1 circuit as a version 1 document (before subtitles, label offsets, texts, the parts list). */
export function circuitDocV1(title = circuitDoc().title): Record<string, unknown> {
  const d = circuitDoc();
  return {
    schema: 1,
    title,
    lang: d.lang,
    page: d.page,
    style: d.style,
    symbols: d.symbols,
    parts: d.parts.map((p) => ({ ...p, labels: undefined })),
    wires: d.wires,
    nodes: d.nodes,
  };
}

const pt = (x: number, y: number) => ({ x, y });

/**
 * The author's case (2026-11-23): lamp HL1 at (3000, 3000), pin 2 at (4000, 3000). Wire `loop`
 * runs right to (15000, 3000) and down to node n1 on a horizontal bus y = 10000 (a T-branch).
 * The bus is `left` from (0, 10000) and `right` to (20000, 10000).
 */
export function busBranchDoc(extra: readonly Wire[] = []): Doc {
  return {
    ...newDocument(),
    symbols,
    parts: [
      {
        id: 'hl1',
        symbol: 'lamp',
        x: 3000,
        y: 3000,
        rotation: 0,
        mirror: false,
        designator: 'HL1',
        value: '',
        labels: NO_LABEL_OFFSETS,
      },
    ],
    nodes: [{ id: 'n1', at: pt(15000, 10000) }],
    wires: [
      {
        id: 'loop',
        a: { kind: 'pin', part: 'hl1', pin: '2' },
        b: { kind: 'node', node: 'n1' },
        bends: [pt(15000, 3000)],
      },
      {
        id: 'left',
        a: { kind: 'free', at: pt(0, 10000) },
        b: { kind: 'node', node: 'n1' },
        bends: [],
      },
      {
        id: 'right',
        a: { kind: 'node', node: 'n1' },
        b: { kind: 'free', at: pt(20000, 10000) },
        bends: [],
      },
      ...extra,
    ],
  };
}

/**
 * Nets (`netsOf`) with the pin names of `parts` erased (all parts when omitted): a rotation or a
 * mirror in place may move a part's wires over to its other pins (ADR-023), but every part stays
 * in the same nets.
 */
export function netsUpToPins(nets: readonly string[][], parts?: ReadonlySet<string>): string[][] {
  const erase = (key: string): string => {
    const part = key.slice(0, key.lastIndexOf(':'));
    return !parts || parts.has(part) ? part : key;
  };
  return nets
    .map((net) => net.map(erase).sort())
    .sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
}

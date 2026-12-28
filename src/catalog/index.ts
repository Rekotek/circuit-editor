import { parseSymbol, type SymbolDef } from '../model/symbol.ts';
import ammeter from './symbols/ammeter.json' with { type: 'json' };
import batteryPack from './symbols/battery-pack.json' with { type: 'json' };
import buttonNo from './symbols/button-no.json' with { type: 'json' };
import buzzer from './symbols/buzzer.json' with { type: 'json' };
import cap from './symbols/cap.json' with { type: 'json' };
import capElectrolytic from './symbols/cap-electrolytic.json' with { type: 'json' };
import cell from './symbols/cell.json' with { type: 'json' };
import diode1n4007 from './symbols/diode-1n4007.json' with { type: 'json' };
import diode1n4148 from './symbols/diode-1n4148.json' with { type: 'json' };
import ground from './symbols/ground.json' with { type: 'json' };
import ic74hc595 from './symbols/ic-74hc595.json' with { type: 'json' };
import icAttiny85 from './symbols/ic-attiny85.json' with { type: 'json' };
import icCd40106n1 from './symbols/ic-cd40106-1.json' with { type: 'json' };
import icCd40106n2 from './symbols/ic-cd40106-2.json' with { type: 'json' };
import icCd40106n3 from './symbols/ic-cd40106-3.json' with { type: 'json' };
import icCd40106n4 from './symbols/ic-cd40106-4.json' with { type: 'json' };
import icCd40106n5 from './symbols/ic-cd40106-5.json' with { type: 'json' };
import icCd40106n6 from './symbols/ic-cd40106-6.json' with { type: 'json' };
import icCd4013n1 from './symbols/ic-cd4013-1.json' with { type: 'json' };
import icCd4013n2 from './symbols/ic-cd4013-2.json' with { type: 'json' };
import icCd4017 from './symbols/ic-cd4017.json' with { type: 'json' };
import icLm386 from './symbols/ic-lm386.json' with { type: 'json' };
import icLm38620 from './symbols/ic-lm386-20.json' with { type: 'json' };
import icNe555 from './symbols/ic-ne555.json' with { type: 'json' };
import icNe555Bistable from './symbols/ic-ne555-bistable.json' with { type: 'json' };
import icNe555Mono from './symbols/ic-ne555-mono.json' with { type: 'json' };
import icNe556n1 from './symbols/ic-ne556-1.json' with { type: 'json' };
import icNe556n2 from './symbols/ic-ne556-2.json' with { type: 'json' };
import icNe556Bistable1 from './symbols/ic-ne556-bistable-1.json' with { type: 'json' };
import icNe556Bistable2 from './symbols/ic-ne556-bistable-2.json' with { type: 'json' };
import icNe556Mono1 from './symbols/ic-ne556-mono-1.json' with { type: 'json' };
import icNe556Mono2 from './symbols/ic-ne556-mono-2.json' with { type: 'json' };
import inductor from './symbols/inductor.json' with { type: 'json' };
import lamp from './symbols/lamp.json' with { type: 'json' };
import ldr from './symbols/ldr.json' with { type: 'json' };
import led from './symbols/led.json' with { type: 'json' };
import ledRgbCa from './symbols/led-rgb-ca.json' with { type: 'json' };
import ledRgbCc from './symbols/led-rgb-cc.json' with { type: 'json' };
import micElectret from './symbols/mic-electret.json' with { type: 'json' };
import modArduinoNano from './symbols/mod-arduino-nano.json' with { type: 'json' };
import modArduinoUno from './symbols/mod-arduino-uno.json' with { type: 'json' };
import modEsp32S3Supermini from './symbols/mod-esp32-s3-supermini.json' with { type: 'json' };
import motor from './symbols/motor.json' with { type: 'json' };
import netLabel from './symbols/net-label.json' with { type: 'json' };
import nmosIrlz44n from './symbols/nmos-irlz44n.json' with { type: 'json' };
import npn from './symbols/npn.json' with { type: 'json' };
import pnp from './symbols/pnp.json' with { type: 'json' };
import pot from './symbols/pot.json' with { type: 'json' };
import powerLabel from './symbols/power-label.json' with { type: 'json' };
import relaySpdt from './symbols/relay-spdt.json' with { type: 'json' };
import resistor from './symbols/resistor.json' with { type: 'json' };
import speaker from './symbols/speaker.json' with { type: 'json' };
import switchSpdt from './symbols/switch-spdt.json' with { type: 'json' };
import switchSpdtCenter from './symbols/switch-spdt-center.json' with { type: 'json' };
import switchSpst from './symbols/switch-spst.json' with { type: 'json' };
import voltmeter from './symbols/voltmeter.json' with { type: 'json' };

export type SectionId =
  'passive' | 'semi' | 'power' | 'control' | 'load' | 'ic' | 'meter' | 'module';

/** Sections open in the palette until the user folds or unfolds one (ADR-030). */
export const OPEN_BY_DEFAULT: readonly SectionId[] = ['passive', 'semi'];

/**
 * A palette row that places elements of one chip at once, in a new package (ADR-041): each
 * element stands at its offset from the cursor, turned and mirrored with the tool.
 */
export interface ElementSet {
  readonly id: string;
  readonly name: { readonly ru: string; readonly lv: string };
  readonly synonyms: readonly string[];
  readonly elements: readonly {
    readonly sym: SymbolDef;
    readonly dx: number;
    readonly dy: number;
  }[];
}

/** A palette row: one symbol or a set of elements. */
export type PaletteEntry = SymbolDef | ElementSet;

export const isElementSet = (e: PaletteEntry): e is ElementSet => 'elements' in e;

/** The symbols among palette rows. */
export const symbolsOf = (entries: readonly PaletteEntry[]): SymbolDef[] =>
  entries.flatMap((e) => (isElementSet(e) ? [] : [e]));

export interface CatalogSection {
  readonly id: SectionId;
  /** The rows in palette order. */
  readonly entries: readonly PaletteEntry[];
  /** The symbols among the rows. */
  readonly symbols: readonly SymbolDef[];
}

const section = (id: SectionId, defs: readonly (unknown | ElementSet)[]): CatalogSection => {
  const entries = defs.map((d) => (isSet(d) ? d : parseSymbol(d)));
  return { id, entries, symbols: symbolsOf(entries) };
};

const isSet = (d: unknown): d is ElementSet =>
  typeof d === 'object' && d !== null && 'elements' in d;

/**
 * NE556 as the author uses it (2026-12-10): one half a generator, the other a one-shot. The
 * second half stands 75 mm to the right: 25 mm between the ends of the facing pins.
 */
export const NE556_PAIR: ElementSet = {
  id: 'ic-ne556-pair',
  name: {
    ru: 'NE556 таймер (мигалка + одновибратор)',
    lv: 'NE556 taimeris (astabilais + monostabilais)',
  },
  synonyms: ['556', 'NE556', 'таймер', 'мигалка', 'генератор', 'одновибратор', 'taimeris'],
  elements: [
    { sym: parseSymbol(icNe556n1), dx: 0, dy: 0 },
    { sym: parseSymbol(icNe556Mono2), dx: 7500, dy: 0 },
  ],
};

/**
 * Catalog by section (SPEC §5), in the order shown in the palette: the most used first, the
 * microcontrollers last (the author, 2026-11-26, ADR-030). Validated at load.
 */
export const SECTIONS: readonly CatalogSection[] = [
  section('passive', [resistor, cap, capElectrolytic, pot, ldr, inductor]),
  section('semi', [npn, pnp, led, diode1n4148, diode1n4007, nmosIrlz44n, ledRgbCc, ledRgbCa]),
  section('power', [batteryPack, cell, ground, powerLabel, netLabel]),
  section('control', [switchSpst, switchSpdt, switchSpdtCenter, buttonNo, relaySpdt]),
  section('load', [lamp, motor, buzzer, speaker, micElectret]),
  section('ic', [
    icNe555,
    icNe555Mono,
    icNe555Bistable,
    NE556_PAIR,
    icNe556n1,
    icNe556Mono1,
    icNe556Bistable1,
    icCd4017,
    icCd4013n1,
    ic74hc595,
    icCd40106n1,
    icLm386,
    icLm38620,
  ]),
  section('meter', [voltmeter, ammeter]),
  section('module', [icAttiny85, modArduinoNano, modArduinoUno, modEsp32S3Supermini]),
];

export const CATALOG: readonly SymbolDef[] = SECTIONS.flatMap((s) => s.symbols);

/**
 * Every element of the multi-element ICs (ADR-018). The palette shows one element of each kind;
 * placing it takes the first free element of that kind in a package.
 */
export const ELEMENTS: readonly SymbolDef[] = [
  icNe556n1,
  icNe556n2,
  icNe556Mono1,
  icNe556Mono2,
  icNe556Bistable1,
  icNe556Bistable2,
  icCd4013n1,
  icCd4013n2,
  icCd40106n1,
  icCd40106n2,
  icCd40106n3,
  icCd40106n4,
  icCd40106n5,
  icCd40106n6,
].map((s) => parseSymbol(s));

/** Elements of the same kind of the same chip, by element number; [] for an ordinary symbol. */
export function elementsLike(sym: SymbolDef): SymbolDef[] {
  const u = sym.unit;
  if (!u) return [];
  return ELEMENTS.filter((s) => s.unit?.chip === u.chip && s.unit.kind === u.kind);
}

/** Every set of elements in the palette. */
export const ELEMENT_SETS: readonly ElementSet[] = SECTIONS.flatMap((s) =>
  s.entries.filter(isElementSet),
);

export function getElementSet(id: string): ElementSet {
  const set = ELEMENT_SETS.find((s) => s.id === id);
  if (!set) throw new Error(`Unknown element set ${id}`);
  return set;
}

export function getSymbol(id: string): SymbolDef {
  const s = CATALOG.find((d) => d.id === id) ?? ELEMENTS.find((d) => d.id === id);
  if (!s) throw new Error(`Unknown symbol ${id}`);
  return s;
}

/** Every symbol in palette order, each element of a chip after the first of its kind. */
export const ALL_SYMBOLS: readonly SymbolDef[] = CATALOG.flatMap((s) =>
  s.unit ? elementsLike(s) : [s],
);

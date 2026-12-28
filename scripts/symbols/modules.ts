// Modules of CATALOG.md §5: pins by the markings on the board, no numbers.
import pinouts from '../../src/catalog/pinouts.json' with { type: 'json' };
import type { FontFace } from '../../src/text/index.ts';
import { icBody, type IcPin } from './ic.ts';
import type { SymbolJson } from './types.ts';

const m = pinouts.modules;
/** Pin id: the marking up to a slash (`D0/RX` → `D0`); `3.3V` → `3V3`. */
const idOf = (name: string): string => (name === '3.3V' ? '3V3' : (name.split('/')[0] ?? name));
const pins = (
  names: readonly string[],
  power = false,
  alt: Record<string, string[]> = {},
): IcPin[] =>
  names.map((name) => ({
    id: idOf(name),
    name,
    number: null,
    power,
    alt: alt[name] ?? [],
  }));

interface ModuleDef {
  readonly id: string;
  readonly title: string;
  readonly ru: string;
  readonly lv: string;
  readonly synonyms: readonly string[];
  readonly source: string;
  readonly left: readonly (IcPin | null)[];
  readonly right: readonly (IcPin | null)[];
  readonly top: readonly IcPin[];
  readonly bottom: readonly IcPin[];
}

const nano = m['Arduino Nano'];
const uno = m['Arduino Uno'];
const esp = m['ESP32-S3 SuperMini'];

const MODULES: readonly ModuleDef[] = [
  {
    id: 'mod-arduino-nano',
    title: 'Arduino Nano',
    ru: 'Arduino Nano',
    lv: 'Arduino Nano',
    synonyms: ['ардуино', 'нано', 'arduino', 'nano', 'микроконтроллер', 'A'],
    source: nano.source,
    left: [...pins(nano.control), null, ...pins(nano.analog)],
    right: pins(nano.digital),
    top: pins(nano.power, true),
    bottom: pins(nano.ground, true),
  },
  {
    id: 'mod-arduino-uno',
    title: 'Arduino Uno',
    ru: 'Arduino Uno',
    lv: 'Arduino Uno',
    synonyms: ['ардуино', 'уно', 'arduino', 'uno', 'микроконтроллер', 'A'],
    source: uno.source,
    left: [...pins(uno.control), null, ...pins(uno.analog), null, ...pins(uno.i2c)],
    right: pins(uno.digital),
    top: pins(uno.power, true),
    bottom: pins(uno.ground, true),
  },
  {
    id: 'mod-esp32-s3-supermini',
    title: 'ESP32-S3 SuperMini',
    ru: 'ESP32-S3 SuperMini',
    lv: 'ESP32-S3 SuperMini',
    synonyms: ['ESP32', 'ESP', 'есп', 'S3', 'supermini', 'микроконтроллер', 'wifi', 'A'],
    source: `docs/CATALOG.md §5.3; ${esp.source}`,
    left: pins(esp.uart, false, esp.alt),
    right: pins(esp.gpio),
    top: pins(esp.power, true),
    bottom: pins(esp.ground, true),
  },
];

export function moduleSymbols(face: FontFace): SymbolJson[] {
  return MODULES.map((d) => {
    const body = icBody(face, { ...d, labelsBelow: true });
    return {
      id: d.id,
      version: 1,
      name: { ru: d.ru, lv: d.lv },
      synonyms: [...d.synonyms],
      prefix: 'A',
      defaultValue: d.title,
      netName: null,
      approval: 'approved',
      gost: '—',
      source: d.source,
      graphics: body.graphics,
      pins: body.pins,
      labels: body.labels,
      valueIsMarking: true,
    };
  });
}

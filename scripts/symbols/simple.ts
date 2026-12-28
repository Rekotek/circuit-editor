// Simple parts and semiconductors of CATALOG.md §2–3, approved by the author on the approval
// sheet (2026-11-22). A new or changed symbol starts as `pending` again.
import type { PinDef, SymbolGraphic } from '../../src/model/symbol.ts';
import { arc, arrow, caption, circle, dashed, head, line, pin, poly, rect, sign } from './draw.ts';
import type { SymbolJson } from './types.ts';

interface Simple {
  readonly id: string;
  readonly version?: number;
  /** A changed or new symbol waits for the author's approval again. */
  readonly pending?: boolean;
  readonly ru: string;
  readonly lv: string;
  readonly synonyms: readonly string[];
  readonly prefix: string | null;
  readonly value: string | null;
  readonly gost: string;
  readonly source: string;
  readonly graphics: readonly (SymbolGraphic | readonly SymbolGraphic[])[];
  readonly pins: readonly PinDef[];
  readonly designator: readonly [number, number];
  readonly label: readonly [number, number];
}

const lead = (x1: number, y1: number, x2: number, y2: number): SymbolGraphic =>
  line(x1, y1, x2, y2, 'pin');

/** The resistor body of the approved `resistor` symbol: 10 × 4 mm. */
const resistorBody: SymbolGraphic[] = [
  lead(-1000, 0, -500, 0),
  rect(-500, -200, 1000, 400),
  lead(500, 0, 1000, 0),
];
const twoPins = (a: string, b: string, x = 1000): PinDef[] => [
  pin(a, -x, 0, 'left'),
  pin(b, x, 0, 'right'),
];

/** Circle with a letter: motor, voltmeter, ammeter. */
const meter = (letter: string, polar: boolean): SymbolGraphic[] => [
  lead(-1000, 0, -500, 0),
  circle(0, 0, 500),
  lead(500, 0, 1000, 0),
  sign(0, 0, letter),
  ...(polar ? [sign(-800, -300, '+'), sign(800, -300, '−')] : []),
];

/** Diode: empty triangle and the cathode bar (as the approved diode), half-height `h`. */
const diode = (x: number, y: number, h: number): SymbolGraphic[] => [
  poly(
    [
      [x - h, y - h],
      [x - h, y + h],
      [x + h, y],
    ],
    true,
  ),
  line(x + h, y - h, x + h, y + h),
];

const rgb = (commonAnode: boolean): SymbolGraphic[] => {
  const g: SymbolGraphic[] = [];
  // The diodes point from the anodes (left) to the cathodes (right) in both variants.
  const [names, bus] = commonAnode ? ([750, -450] as const) : ([-750, 450] as const);
  ['R', 'G', 'B'].forEach((name, i) => {
    const y = (i - 1) * 500;
    g.push(...diode(0, y, 175));
    g.push(lead(names, y, Math.sign(names) * 175, y));
    g.push(line(Math.sign(bus) * 175, y, bus, y, 'pin'));
    g.push(caption(Math.sign(names) * 500, y - 60, name));
  });
  g.push(line(bus, -500, bus, 500, 'pin'), circle(bus, 0, 60, true));
  g.push(lead(bus, 0, Math.sign(bus) * 750, 0));
  g.push(...arrow(-50, -800, 150, -1000), ...arrow(150, -800, 350, -1000));
  return g;
};

const SIMPLE: readonly Simple[] = [
  {
    id: 'battery-pack',
    version: 2,
    ru: 'Батарейный блок',
    lv: 'Bateriju bloks',
    synonyms: ['батарея', 'батарейка', 'baterija', 'GB'],
    prefix: 'GB',
    value: '4,5 В',
    gost: 'ГОСТ 2.768',
    source:
      'docs/CATALOG.md §2: две пары пластин, длинная тонкая — плюс, короткая толстая — минус; между элементами — пунктир (автор, 2026-11-22)',
    graphics: [
      lead(-1000, 0, -500, 0),
      line(-500, -500, -500, 500),
      line(-300, -250, -300, 250, 'thick'),
      dashed(-300, 0, 300, 0, 'pin', [100, 100]),
      line(300, -500, 300, 500),
      line(500, -250, 500, 250, 'thick'),
      lead(500, 0, 1000, 0),
      sign(-750, -400, '+'),
      sign(750, -400, '−'),
    ],
    pins: [pin('+', -1000, 0, 'left', true), pin('-', 1000, 0, 'right', true)],
    designator: [0, -900],
    label: [0, 750],
  },
  {
    id: 'cell',
    ru: 'Элемент питания',
    lv: 'Elements',
    synonyms: ['батарейка', 'элемент', 'пальчиковая', 'AA', 'baterija', 'GB'],
    prefix: 'GB',
    value: '1,5 В',
    gost: 'ГОСТ 2.768',
    source: 'docs/CATALOG.md §2: одна пара пластин',
    graphics: [
      lead(-500, 0, -100, 0),
      line(-100, -500, -100, 500),
      line(100, -250, 100, 250, 'thick'),
      lead(100, 0, 500, 0),
      sign(-350, -400, '+'),
      sign(350, -400, '−'),
    ],
    pins: [pin('+', -500, 0, 'left', true), pin('-', 500, 0, 'right', true)],
    designator: [0, -900],
    label: [0, 750],
  },
  {
    id: 'switch-spdt',
    ru: 'Переключатель с фиксацией',
    lv: 'Pārslēdzējs',
    synonyms: ['переключатель', 'перекидной', 'тумблер', 'SPDT', 'pārslēdzējs', 'SA'],
    prefix: 'SA',
    value: null,
    gost: 'ГОСТ 2.755',
    source:
      'docs/CATALOG.md §2: перекидной контакт; версия 2 — по рисунку автора (2026-11-23): вывод com на уровне контакта a, ступенька вниз до уровня b, рычаг пересекает a',
    version: 2,
    graphics: [
      lead(-750, -250, -500, -250),
      line(-500, -250, -500, 250),
      line(-500, 250, 450, -450),
      lead(100, -250, 750, -250),
      lead(250, 250, 750, 250),
    ],
    pins: [
      pin('com', -750, -250, 'left'),
      pin('a', 750, -250, 'right'),
      pin('b', 750, 250, 'right'),
    ],
    designator: [0, -900],
    label: [0, 750],
  },
  {
    id: 'switch-spdt-center',
    ru: 'Переключатель с нейтральным положением',
    lv: 'Pārslēdzējs ar neitrālu stāvokli',
    synonyms: [
      'переключатель',
      'нейтраль',
      'среднее положение',
      'ON-OFF-ON',
      'SPDT',
      'pārslēdzējs',
      'SA',
    ],
    prefix: 'SA',
    value: null,
    gost: 'ГОСТ 2.755',
    source:
      'docs/CATALOG.md §2: перекидной контакт с нейтральным (средним) положением — по рисунку автора (2026-11-23): короткий штрих между контактами a и b',
    graphics: [
      lead(-1000, 0, -250, 0),
      line(-250, 0, 400, -650),
      lead(150, -500, 1000, -500),
      // The neutral position: a contact that connects nowhere.
      line(250, 0, 500, 0),
      lead(250, 500, 1000, 500),
    ],
    pins: [
      pin('com', -1000, 0, 'left'),
      pin('a', 1000, -500, 'right'),
      pin('b', 1000, 500, 'right'),
    ],
    designator: [0, -1000],
    label: [0, 900],
  },

  {
    id: 'button-no',
    ru: 'Кнопка',
    lv: 'Poga',
    synonyms: ['кнопка', 'тактовая кнопка', 'button', 'poga', 'SB'],
    prefix: 'SB',
    value: null,
    gost: 'ГОСТ 2.755',
    source:
      'docs/CATALOG.md §2: замыкающий контакт с толкателем; версия 2 — по рисунку автора (2026-11-23): перемычка над разрывом, толкатель вверх',
    version: 2,
    graphics: [
      lead(-750, 0, -250, 0),
      lead(250, 0, 750, 0),
      // The bridge over the gap and the push rod on it.
      line(-400, -250, 400, -250),
      line(0, -250, 0, -500),
    ],
    pins: twoPins('1', '2', 750),
    designator: [0, -850],
    label: [0, 500],
  },
  {
    id: 'relay-spdt',
    ru: 'Реле',
    lv: 'Relejs',
    synonyms: ['реле', 'relay', 'relejs', 'K'],
    prefix: 'K',
    value: '5 В',
    gost: 'ГОСТ 2.756, ГОСТ 2.755',
    source:
      'docs/CATALOG.md §2: обмотка-прямоугольник и перекидной контакт в одном символе, связь штриховой линией',
    graphics: [
      // Coil.
      lead(-750, -750, -750, -300),
      rect(-1250, -300, 1000, 600),
      lead(-750, 300, -750, 750),
      // Changeover contact; the lever rests on `nc`.
      lead(1000, 750, 1000, 250),
      line(1000, 250, 725, -300),
      lead(750, -750, 750, -250),
      lead(1250, -750, 1250, -250),
      // Mechanical link from the coil to the moving contact.
      dashed(-250, 0, 875, 0, 'thin', [100, 75]),
      caption(690, -500, 'НЗ', 'left'),
      caption(1310, -500, 'НР', 'right'),
    ],
    pins: [
      pin('coil1', -750, -750, 'up'),
      pin('coil2', -750, 750, 'down'),
      pin('com', 1000, 750, 'down'),
      pin('no', 1250, -750, 'up'),
      pin('nc', 750, -750, 'up'),
    ],
    designator: [-1450, -250],
    // Below the coil, right of its lead: on a turned part it does not land on the designator.
    label: [-200, 500],
  },
  {
    id: 'motor',
    ru: 'Мотор',
    lv: 'Motors',
    synonyms: ['двигатель', 'моторчик', 'электродвигатель', 'motor', 'M'],
    prefix: 'M',
    value: null,
    gost: 'ГОСТ 2.722',
    source: 'docs/CATALOG.md §2: круг с буквой М; щётки у выводов (автор, 2026-11-22)',
    graphics: [
      // A collector motor: the two brushes sit on the circle where the leads come in.
      lead(-1000, 0, -700, 0),
      rect(-700, -150, 200, 300),
      circle(0, 0, 500),
      rect(500, -150, 200, 300),
      lead(700, 0, 1000, 0),
      sign(0, 0, 'M'),
    ],
    pins: twoPins('1', '2'),
    designator: [0, -750],
    label: [0, 750],
  },
  {
    id: 'buzzer',
    ru: 'Пищалка (зуммер)',
    lv: 'Pīkstulis',
    synonyms: ['пищалка', 'зуммер', 'звонок', 'buzzer', 'пьезо', 'pīkstulis', 'HA'],
    prefix: 'HA',
    value: null,
    gost: 'ГОСТ 2.741',
    source: 'docs/CATALOG.md §2: зуммер, полярность подписана',
    graphics: [
      arc(0, 0, 500, 180, 360),
      line(-500, 0, 500, 0),
      lead(-250, 0, -250, 500),
      lead(250, 0, 250, 500),
      sign(-550, 350, '+'),
      sign(550, 350, '−'),
    ],
    pins: [pin('+', -250, 500, 'down'), pin('-', 250, 500, 'down')],
    designator: [-750, -300],
    label: [750, -300],
  },
  {
    id: 'speaker',
    ru: 'Динамик',
    lv: 'Skaļrunis',
    synonyms: ['динамик', 'громкоговоритель', 'speaker', 'skaļrunis', 'BA'],
    prefix: 'BA',
    value: '8 Ом',
    gost: 'ГОСТ 2.741',
    source: 'docs/CATALOG.md §2: громкоговоритель',
    graphics: [
      // The leads come in from above and below (author, 2026-11-22).
      lead(-250, -750, -250, -400),
      lead(-250, 750, -250, 400),
      rect(-500, -400, 500, 800),
      poly([
        [0, -400],
        [500, -750],
        [500, 750],
        [0, 400],
      ]),
    ],
    pins: [pin('1', -250, -750, 'up'), pin('2', -250, 750, 'down')],
    // On opposite sides: turned by 90° they do not land on each other.
    designator: [900, 0],
    label: [-900, 0],
  },
  {
    id: 'mic-electret',
    ru: 'Электретный микрофон',
    lv: 'Elektrētmikrofons',
    synonyms: ['микрофон', 'mic', 'microphone', 'mikrofons', 'BM'],
    prefix: 'BM',
    value: null,
    gost: 'ГОСТ 2.741',
    source: 'docs/CATALOG.md §2: микрофон, полярность подписана',
    graphics: [
      // The leads come in from above and below (author, 2026-11-22).
      lead(0, -750, 0, -400),
      lead(0, 750, 0, 400),
      circle(0, 0, 400),
      line(400, -400, 400, 400),
      sign(-300, -600, '+'),
      sign(-300, 600, '−'),
    ],
    pins: [pin('+', 0, -750, 'up'), pin('-', 0, 750, 'down')],
    designator: [800, -300],
    label: [800, 300],
  },
  {
    id: 'voltmeter',
    ru: 'Вольтметр',
    lv: 'Voltmetrs',
    synonyms: ['вольтметр', 'voltmeter', 'напряжение', 'PV'],
    prefix: 'PV',
    value: null,
    gost: 'ГОСТ 2.729',
    source: 'docs/CATALOG.md §2: круг с V',
    graphics: [meter('V', true)],
    pins: twoPins('+', '-'),
    designator: [0, -750],
    label: [0, 750],
  },
  {
    id: 'ammeter',
    ru: 'Амперметр',
    lv: 'Ampērmetrs',
    synonyms: ['амперметр', 'ammeter', 'ток', 'PA'],
    prefix: 'PA',
    value: null,
    gost: 'ГОСТ 2.729',
    source: 'docs/CATALOG.md §2: круг с A',
    graphics: [meter('A', true)],
    pins: twoPins('+', '-'),
    designator: [0, -750],
    label: [0, 750],
  },
  {
    id: 'ldr',
    ru: 'Фоторезистор',
    lv: 'Fotorezistors',
    synonyms: ['фоторезистор', 'датчик света', 'LDR', 'fotorezistors', 'R'],
    prefix: 'R',
    value: null,
    gost: 'ГОСТ 2.730',
    source:
      'docs/CATALOG.md §2: резистор в круге, стрелки света снаружи (ГОСТ 2.730; рисунок автора, 2026-11-23)',
    version: 2,
    graphics: [
      resistorBody,
      circle(0, 0, 650),
      arrow(-800, -1150, -400, -575),
      arrow(-400, -1250, 0, -675),
    ],
    pins: twoPins('1', '2'),
    designator: [850, -600],
    label: [0, 850],
  },
  {
    id: 'pot',
    ru: 'Переменный резистор',
    lv: 'Mainīgais rezistors',
    synonyms: ['потенциометр', 'переменный', 'подстроечный', 'potenciometrs', 'pot', 'R'],
    prefix: 'R',
    value: '10к',
    gost: 'ГОСТ 2.728',
    source: 'docs/CATALOG.md §2: стрелка движка к корпусу',
    graphics: [
      resistorBody,
      line(0, -750, 0, -200, 'pin'),
      head({ x: 0, y: -750 }, { x: 0, y: -200 }),
    ],
    pins: [...twoPins('1', '2'), pin('w', 0, -750, 'up')],
    designator: [550, -500],
    label: [0, 350],
  },
  {
    id: 'inductor',
    ru: 'Катушка индуктивности',
    lv: 'Induktivitātes spole',
    synonyms: ['катушка', 'индуктивность', 'дроссель', 'spole', 'L'],
    prefix: 'L',
    value: null,
    gost: 'ГОСТ 2.723',
    source: 'docs/CATALOG.md §2: полуокружности',
    graphics: [
      lead(-1000, 0, -750, 0),
      arc(-500, 0, 250, 180, 360),
      arc(0, 0, 250, 180, 360),
      arc(500, 0, 250, 180, 360),
      lead(750, 0, 1000, 0),
    ],
    pins: twoPins('1', '2'),
    designator: [0, -400],
    label: [0, 200],
  },
  {
    id: 'diode-1n4148',
    ru: 'Диод импульсный',
    lv: 'Impulsu diode',
    synonyms: ['диод', '1N4148', '4148', 'VD', 'diode'],
    prefix: 'VD',
    value: '1N4148',
    gost: 'ГОСТ 2.730',
    source:
      'docs/CATALOG.md §3; https://www.onsemi.com/pdf/datasheet/1n914-d.pdf (катод — полоса); УГО как у diode-1n4007',
    graphics: [lead(-750, 0, -250, 0), diode(0, 0, 250), lead(250, 0, 750, 0)],
    pins: twoPins('A', 'K', 750),
    designator: [0, -400],
    label: [0, 400],
  },
  {
    id: 'led-rgb-cc',
    ru: 'RGB-светодиод, общий катод',
    lv: 'RGB gaismas diode, kopīgs katods',
    synonyms: ['RGB', 'светодиод', 'трёхцветный', 'общий катод', 'gaismas diode', 'VD'],
    prefix: 'VD',
    value: null,
    gost: 'ГОСТ 2.730',
    source: 'docs/CATALOG.md §3: выводы R, G, B, K; порядок ножек не показывается',
    graphics: [rgb(false)],
    pins: [
      pin('R', -750, -500, 'left'),
      pin('G', -750, 0, 'left'),
      pin('B', -750, 500, 'left'),
      pin('K', 750, 0, 'right'),
    ],
    designator: [900, -550],
    label: [0, 800],
  },
  {
    id: 'led-rgb-ca',
    ru: 'RGB-светодиод, общий анод',
    lv: 'RGB gaismas diode, kopīgs anods',
    synonyms: ['RGB', 'светодиод', 'трёхцветный', 'общий анод', 'gaismas diode', 'VD'],
    prefix: 'VD',
    value: null,
    gost: 'ГОСТ 2.730',
    source: 'docs/CATALOG.md §3: выводы R, G, B, A; порядок ножек не показывается',
    graphics: [rgb(true)],
    pins: [
      pin('R', 750, -500, 'right'),
      pin('G', 750, 0, 'right'),
      pin('B', 750, 500, 'right'),
      pin('A', -750, 0, 'left'),
    ],
    designator: [-900, -550],
    label: [0, 800],
  },
  {
    id: 'pnp',
    ru: 'Транзистор PNP',
    lv: 'PNP tranzistors',
    synonyms: ['транзистор', '2N2907', 'VT', 'tranzistors'],
    prefix: 'VT',
    value: '2N2907',
    gost: 'ГОСТ 2.730',
    source: 'docs/CATALOG.md §3: выводы B/C/E, номера ножек не показываются (зависят от модели)',
    graphics: [
      circle(0, 0, 600),
      lead(-750, 0, -200, 0),
      line(-200, -350, -200, 350),
      line(-200, -150, 250, -500),
      lead(250, -500, 250, -750),
      line(-200, 150, 250, 500),
      lead(250, 500, 250, 750),
      // Emitter arrow towards the base.
      head({ x: 250, y: 500 }, { x: -60, y: 259 }),
    ],
    pins: [pin('B', -750, 0, 'left'), pin('C', 250, -750, 'up'), pin('E', 250, 750, 'down')],
    // A step sideways keeps the two labels on separate lines when the part is turned.
    designator: [750, -250],
    label: [1250, 250],
    version: 2,
  },
  {
    id: 'nmos-irlz44n',
    ru: 'Полевой транзистор N-канальный',
    lv: 'N-kanāla MOSFET',
    synonyms: ['полевой', 'мосфет', 'MOSFET', 'IRLZ44N', 'транзистор', 'VT', 'tranzistors'],
    prefix: 'VT',
    value: 'IRLZ44N',
    gost: 'ГОСТ 2.730',
    source:
      'docs/CATALOG.md §3; даташит Infineon IRLZ44NPbF (TO-220: 1-G, 2-D, 3-S); МОП с индуцированным каналом n-типа, подложка соединена с истоком',
    graphics: [
      circle(0, 0, 600),
      lead(-750, 0, -250, 0),
      line(-250, -350, -250, 350),
      // Channel in three pieces: an enhancement-mode device.
      line(-100, -425, -100, -200),
      line(-100, -110, -100, 110),
      line(-100, 200, -100, 425),
      line(-100, -300, 250, -300),
      lead(250, -300, 250, -750),
      line(-100, 300, 250, 300),
      lead(250, 300, 250, 750),
      // Substrate, tied to the source; the arrow points at the channel (n-type).
      line(-100, 0, 250, 0),
      line(250, 0, 250, 300),
      head({ x: 250, y: 0 }, { x: -100, y: 0 }),
    ],
    pins: [pin('G', -750, 0, 'left'), pin('D', 250, -750, 'up'), pin('S', 250, 750, 'down')],
    // A step sideways keeps the two labels on separate lines when the part is turned.
    designator: [750, -250],
    label: [1250, 250],
    version: 2,
  },
];

export function simpleSymbols(): SymbolJson[] {
  return SIMPLE.map((s) => ({
    id: s.id,
    version: s.version ?? 1,
    name: { ru: s.ru, lv: s.lv },
    synonyms: [...s.synonyms],
    prefix: s.prefix,
    defaultValue: s.value,
    netName: null,
    approval: s.pending ? 'pending' : 'approved',
    gost: s.gost,
    source: s.source,
    graphics: s.graphics.flat() as SymbolGraphic[],
    pins: [...s.pins],
    labels: {
      designator: { x: s.designator[0], y: s.designator[1] },
      value: { x: s.label[0], y: s.label[1] },
    },
  }));
}

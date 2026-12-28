import {
  circle,
  DEFAULT_LINE_STYLE,
  junction,
  label,
  line,
  pageSize,
  placeLabel,
  rect,
  scaleBar,
  textBlock,
  withBase,
  type GroupPrim,
  type LineStyle,
  type Prim,
  type Scene,
} from '../scene/index.ts';
import type { FontSet } from '../text/index.ts';
import { hmmToMm, placement, type QuarterTurn } from '../units/index.ts';

/** Hundredths of a mm → "0,35" (two decimals, Russian decimal comma). */
export function formatMm(hmm: number): string {
  return hmmToMm(hmm).toFixed(2).replace('.', ',');
}

export const LAB_TEXTS = {
  question: 'Как работает эта схема?',
  questionLv: 'Kā darbojas šī shēma?',
  ohm: '220 Ω',
  micro: '10 µF',
  latvian: 'ā č ē ģ ī ķ ļ ņ š ū ž  Ā Č Ē Ģ Ī Ķ Ļ Ņ Š Ū Ž',
  paragraph:
    'Когда мы замыкаем выключатель, ток от батарейки течёт через лампочку, и она светится. ' +
    'Если разомкнуть цепь, ток прекращается и лампочка гаснет. Резистор ограничивает ток, ' +
    'поэтому светодиод не сгорает. Попробуй заменить резистор 220 Ω на 1 кΩ и посмотри, ' +
    'как изменится яркость. Конденсатор 10 µF сглаживает пульсации напряжения.',
} as const;

/** Paragraph block geometry (ADR-006 criterion: an 80 mm line). */
export const LAB_PARAGRAPH = { x: 1000, y: 5600, width: 8000, size: 350, lineHeight: 1.3 } as const;
/** Control segments on the card, 100 mm each. */
export const LAB_SEGMENTS = {
  horizontal: { from: { x: 1000, y: 4800 }, to: { x: 11000, y: 4800 } },
  vertical: { from: { x: 20000, y: 1000 }, to: { x: 20000, y: 11000 } },
} as const;

const TURNS: QuarterTurn[] = [0, 90, 180, 270];

/** A resistor-like part: 10 × 4 mm body, 2.5 mm pins, labels above and below. Local origin = centre. */
function resistor(
  style: LineStyle,
  fonts: FontSet,
  x: number,
  y: number,
  rotation: QuarterTurn,
  mirror: boolean,
): Prim[] {
  const m = placement({ x, y, rotation, mirror });
  const body: GroupPrim = {
    kind: 'group',
    transform: m,
    children: [
      rect(style, 'outline', -500, -200, 1000, 400),
      line(style, 'pin', { x: -750, y: 0 }, { x: -500, y: 0 }),
      line(style, 'pin', { x: 500, y: 0 }, { x: 750, y: 0 }),
      // Pin-1 marker so mirroring is visible.
      circle(style, 'thin', { x: -750, y: 0 }, 60),
    ],
  };
  return [
    body,
    placeLabel(fonts, 'R1', m, { x: 0, y: -350 }, 300),
    placeLabel(fonts, '10к', m, { x: 0, y: 350 }, 300),
  ];
}

/**
 * The stage-0 lab card: A5 landscape. `base` is the base line thickness (default 0.35 mm);
 * doubling it must double every stroke and junction and change nothing else.
 */
export function labScene(fonts: FontSet, base = DEFAULT_LINE_STYLE.base): Scene {
  const style = withBase(DEFAULT_LINE_STYLE, base);
  const { width, height } = pageSize('A5', 'landscape');
  const items: Prim[] = [];

  // Texts.
  items.push(label(fonts, 'bold', LAB_TEXTS.question, { x: 1000, y: 1500 }, 500, 'left'));
  items.push(label(fonts, 'regular', LAB_TEXTS.questionLv, { x: 1000, y: 2200 }, 450, 'left'));
  items.push(
    label(
      fonts,
      'regular',
      `${LAB_TEXTS.ohm}    ${LAB_TEXTS.micro}`,
      { x: 1000, y: 2900 },
      450,
      'left',
    ),
  );
  items.push(label(fonts, 'regular', LAB_TEXTS.latvian, { x: 1000, y: 3600 }, 400, 'left'));

  // Control segments with a 10 mm scale.
  const { horizontal: hs, vertical: vs } = LAB_SEGMENTS;
  const ticks = { long: 300, short: 180 };
  items.push(...scaleBar(style, hs.from, { axis: 'x', side: -1, ticks }));
  items.push(...scaleBar(style, vs.from, { axis: 'y', side: -1, ticks }));
  items.push(
    label(fonts, 'regular', '100 мм', { x: hs.from.x + 5000, y: hs.from.y + 450 }, 300, 'center'),
  );

  // Junction dots at base and 2 × base (0.35 and 0.70 mm by default).
  [style, withBase(style, style.base * 2)].forEach((s, i) => {
    const cx = 13000 + i * 3500;
    const cy = 2500;
    items.push(line(s, 'wire', { x: cx - 1000, y: cy }, { x: cx + 1000, y: cy }));
    items.push(line(s, 'wire', { x: cx, y: cy }, { x: cx, y: cy + 1000 }));
    items.push(junction(s, { x: cx, y: cy }));
    items.push(
      label(fonts, 'regular', `база ${formatMm(s.base)} мм`, { x: cx, y: cy - 500 }, 280, 'center'),
    );
  });

  // Paragraph in an 80 mm block, with the block frame drawn thin for reference.
  const p = LAB_PARAGRAPH;
  items.push(
    ...textBlock(
      fonts,
      'regular',
      LAB_TEXTS.paragraph,
      { x: p.x, y: p.y },
      {
        width: p.width,
        size: p.size,
        lineHeight: p.lineHeight,
        align: 'left',
      },
    ),
  );
  items.push(line(style, 'thin', { x: p.x, y: p.y - 200 }, { x: p.x, y: p.y - 50 }, 'butt'));
  items.push(
    line(
      style,
      'thin',
      { x: p.x + p.width, y: p.y - 200 },
      { x: p.x + p.width, y: p.y - 50 },
      'butt',
    ),
  );

  // Labels: 4 rotations × 2 mirrors.
  [false, true].forEach((mirror, row) => {
    TURNS.forEach((rotation, col) => {
      const x = 10500 + col * 2200;
      const y = 7200 + row * 3600;
      items.push(...resistor(style, fonts, x, y, rotation, mirror));
      items.push(
        label(
          fonts,
          'regular',
          `${rotation}°${mirror ? ' X' : ''}`,
          { x, y: y + 1700 },
          250,
          'center',
        ),
      );
    });
  });

  return { width, height, items };
}

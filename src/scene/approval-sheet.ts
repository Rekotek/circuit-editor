import type { Box } from '../model/geometry.ts';
import { partBounds, partTransform } from '../model/geometry.ts';
import { pageSize } from '../model/page.ts';
import { singlePartDoc } from '../model/single-part.ts';
import type { PinDef, SymbolDef } from '../model/symbol.ts';
import type { FontSet } from '../text/index.ts';
import { apply, applyLinear, translate, type Point, type QuarterTurn } from '../units/index.ts';
import { label, line, textBlock } from './build.ts';
import { layoutDocument } from './document-scene.ts';
import { DEFAULT_LINE_STYLE } from './style.ts';
import type { Prim, Scene, TextPrim } from './types.ts';

/**
 * Symbol approval sheet (SPEC §5): every symbol at 0° and 90° with its designator and value, the
 * names and numbers of its pins, id and version; symbols that wait for approval are marked.
 * A4 portrait, as many pages as it takes. The symbols are drawn by the same code as on a card.
 */

export const APPROVAL_STRINGS = {
  title: 'ECDE — лист утверждения символов',
  legend:
    'Каждый символ — в положении 0° и 90°. Мелкие подписи у концов выводов — имена выводов из данных; на карточке их нет. В списке выводов «/» перед именем — инверсный вывод (на символе — черта над именем или кружок на выводе).',
  page: (n: number, of: number): string => `стр. ${n} из ${of}`,
  version: 'версия',
  pending: 'ЖДЁТ УТВЕРЖДЕНИЯ',
  approved: 'утверждён',
  pins: 'Выводы',
  noNumbers: 'без номеров',
  prefix: 'Обозначение',
  noPrefix: 'без обозначения',
} as const;

const MARGIN = 1000;
const INFO_WIDTH = 5200;
const GAP = 500;
const TEXT = 280;
const SMALL = 230;
const LINE = 1.3;
/** Free space kept around a drawn symbol (pin names stick out of its bounds). */
const VIEW_PAD = 450;

const bare = (name: string): string => name.replaceAll('~', '');
/** In running text the bar of an inverted name is written as a slash: «/RESET». */
const inList = (name: string): string => name.replaceAll('~', '/');

interface View {
  readonly prims: Prim[];
  /** Bounds around the part's origin. */
  readonly box: Box;
}

/** Small name at the end of a pin whose name the symbol itself does not draw. */
function pinName(fonts: FontSet, pin: PinDef, at: Point, dir: Point): TextPrim {
  const cap = (fonts.regular.capHeight / fonts.regular.unitsPerEm) * SMALL;
  const gap = 90;
  if (dir.x !== 0) {
    return label(
      fonts,
      'regular',
      bare(pin.name),
      { x: at.x + dir.x * gap, y: at.y + cap / 2 },
      SMALL,
      dir.x > 0 ? 'left' : 'right',
    );
  }
  return label(
    fonts,
    'regular',
    bare(pin.name),
    { x: at.x, y: dir.y < 0 ? at.y - gap : at.y + gap + cap },
    SMALL,
    'center',
  );
}

const DIRS: Record<PinDef['dir'], Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

function view(fonts: FontSet, sym: SymbolDef, rotation: QuarterTurn): View {
  const doc = singlePartDoc(
    sym,
    { x: 0, y: 0, rotation, mirror: false },
    {
      designator: sym.prefix === null ? null : `${sym.prefix}1`,
      value: sym.defaultValue ?? (sym.netFromValue ? 'NET' : ''),
    },
  );
  const [part] = doc.parts;
  if (!part) throw new Error('approval sheet: part missing');
  const layout = layoutDocument(doc, fonts);
  const prims: Prim[] = [...layout.scene.items];
  // Names the symbol shows itself: pin names of an IC, captions (R, G, B), polarity signs.
  const drawn = new Set(
    sym.graphics.flatMap((g) =>
      g.kind === 'text' || g.kind === 'sign' ? [g.text.replace('−', '-')] : [],
    ),
  );
  const m = partTransform(part);
  for (const p of sym.pins) {
    if (drawn.has(p.name)) continue;
    prims.push(pinName(fonts, p, apply(m, p.at), applyLinear(m, DIRS[p.dir])));
  }
  const b = partBounds(doc, part);
  const boxes = [b, ...layout.labels.map((l) => l.box)];
  return {
    prims,
    box: {
      x0: Math.min(...boxes.map((q) => q.x0)) - VIEW_PAD,
      y0: Math.min(...boxes.map((q) => q.y0)) - VIEW_PAD,
      x1: Math.max(...boxes.map((q) => q.x1)) + VIEW_PAD,
      y1: Math.max(...boxes.map((q) => q.y1)) + VIEW_PAD,
    },
  };
}

/** The pins as text: «1 — DISCH, 2 — THRES» for numbered pins, names otherwise. */
export function pinList(sym: SymbolDef): string {
  const numbered = sym.pins.every((p) => p.number !== null);
  const items = numbered
    ? [...sym.pins]
        .sort((a, b) => Number(a.number) - Number(b.number))
        .map((p) => `${p.number ?? ''} — ${inList(p.name)}`)
    : sym.pins.map((p) => inList(p.name));
  const tail = numbered ? '' : ` (${APPROVAL_STRINGS.noNumbers})`;
  return `${APPROVAL_STRINGS.pins}: ${items.join(', ')}${tail}`;
}

interface Cell {
  readonly prims: Prim[];
  readonly height: number;
}

function cell(fonts: FontSet, sym: SymbolDef, width: number): Cell {
  const prims: Prim[] = [];
  let y = 0;
  const put = (font: 'regular' | 'bold', text: string, size = TEXT): void => {
    const lines = textBlock(
      fonts,
      font,
      text,
      { x: 0, y },
      {
        width: INFO_WIDTH,
        size,
        lineHeight: LINE,
        align: 'left',
      },
    );
    prims.push(...lines);
    y += lines.length * size * LINE;
  };
  const S = APPROVAL_STRINGS;
  put('bold', sym.name.ru, 320);
  if (sym.name.lv !== sym.name.ru) put('regular', sym.name.lv);
  put('regular', `ID: ${sym.id} · ${S.version} ${sym.version}`);
  put(
    sym.approval === 'pending' ? 'bold' : 'regular',
    sym.approval === 'pending' ? S.pending : S.approved,
  );
  put(
    'regular',
    `${sym.prefix === null ? S.noPrefix : `${S.prefix}: ${sym.prefix}`}${sym.gost === '—' ? '' : ` · ${sym.gost}`}`,
  );
  put('regular', pinList(sym), SMALL);
  const infoHeight = y;

  // The two views side by side when they fit beside the text, otherwise one under the other.
  const views = ([0, 90] as const).map((r) => ({ r, ...view(fonts, sym, r) }));
  const w = (v: View): number => v.box.x1 - v.box.x0;
  const h = (v: View): number => v.box.y1 - v.box.y0;
  const room = width - INFO_WIDTH - GAP;
  const [v0, v90] = views as [(typeof views)[number], (typeof views)[number]];
  const beside = w(v0) + GAP + w(v90) <= room;
  const captionH = SMALL * LINE;
  const place = (v: (typeof views)[number], x: number, top: number): void => {
    prims.push(label(fonts, 'regular', `${v.r}°`, { x, y: top + SMALL }, SMALL, 'left'));
    prims.push({
      kind: 'group',
      transform: translate(x - v.box.x0, top + captionH - v.box.y0),
      children: v.prims,
    });
  };
  const x0 = INFO_WIDTH + GAP;
  let viewsHeight: number;
  if (beside) {
    place(v0, x0, 0);
    place(v90, x0 + w(v0) + GAP, 0);
    viewsHeight = captionH + Math.max(h(v0), h(v90));
  } else {
    place(v0, x0, 0);
    place(v90, x0, captionH + h(v0) + GAP);
    viewsHeight = 2 * captionH + h(v0) + GAP + h(v90);
  }
  return { prims, height: Math.max(infoHeight, viewsHeight) };
}

export function approvalSheetScenes(symbols: readonly SymbolDef[], fonts: FontSet): Scene[] {
  const page = pageSize('A4', 'portrait');
  const width = page.width - 2 * MARGIN;
  const headerHeight = 1400;
  const bottom = page.height - MARGIN;
  const pages: Prim[][] = [];
  let items: Prim[] = [];
  let y = MARGIN + headerHeight;
  for (const sym of symbols) {
    const c = cell(fonts, sym, width);
    if (y + c.height > bottom && items.length > 0) {
      pages.push(items);
      items = [];
      y = MARGIN + headerHeight;
    }
    items.push({ kind: 'group', transform: translate(MARGIN, y), children: c.prims });
    y += c.height + GAP / 2;
    items.push(
      line(DEFAULT_LINE_STYLE, 'thin', { x: MARGIN, y }, { x: page.width - MARGIN, y }, 'butt'),
    );
    y += GAP / 2;
  }
  if (items.length > 0) pages.push(items);
  return pages.map((body, i) => ({
    ...page,
    items: [
      label(fonts, 'bold', APPROVAL_STRINGS.title, { x: MARGIN, y: MARGIN + 350 }, 380, 'left'),
      label(
        fonts,
        'regular',
        APPROVAL_STRINGS.page(i + 1, pages.length),
        { x: page.width - MARGIN, y: MARGIN + 350 },
        TEXT,
        'right',
      ),
      ...textBlock(
        fonts,
        'regular',
        APPROVAL_STRINGS.legend,
        { x: MARGIN, y: MARGIN + 500 },
        {
          width,
          size: SMALL,
          lineHeight: LINE,
          align: 'left',
        },
      ),
      ...body,
    ],
  }));
}

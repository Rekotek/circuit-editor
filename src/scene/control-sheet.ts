import type { FontSet } from '../text/index.ts';
import { label } from './build.ts';
import { pageSize } from './pages.ts';
import { scaleBar, SCALE_BAR_LENGTH } from './scale-bar.ts';
import { DEFAULT_LINE_STYLE } from './style.ts';
import type { Prim, Scene } from './types.ts';

/**
 * Control sheet (SPEC §4): A4 portrait, a horizontal and a vertical 100 mm segment
 * with a scale every 10 mm and the caption "должно быть ровно 100 мм".
 */
export function controlSheetScene(fonts: FontSet): Scene {
  const { width, height } = pageSize('A4', 'portrait');
  const style = DEFAULT_LINE_STYLE;
  const items: Prim[] = [];
  const ox = 5_500;
  const oy = 6_000; // horizontal segment start
  const vx = 3_000;
  const vy = 11_000; // vertical segment start

  const ticks = { long: 400, short: 250 };
  items.push(...scaleBar(style, { x: ox, y: oy }, { axis: 'x', side: -1, ticks }));
  items.push(...scaleBar(style, { x: vx, y: vy }, { axis: 'y', side: 1, ticks }));
  for (let i = 0; i <= 10; i++) {
    const t = i * 1_000;
    items.push(label(fonts, 'regular', String(i * 10), { x: ox + t, y: oy - 550 }, 280, 'center'));
    items.push(
      label(fonts, 'regular', String(i * 10), { x: vx + 550, y: vy + t + 100 }, 280, 'left'),
    );
  }

  items.push(label(fonts, 'bold', 'Контрольный лист', { x: 2_000, y: 2_500 }, 600, 'left'));
  items.push(
    label(
      fonts,
      'regular',
      'должно быть ровно 100 мм',
      { x: ox + SCALE_BAR_LENGTH / 2, y: oy + 700 },
      400,
      'center',
    ),
  );
  items.push(
    label(
      fonts,
      'regular',
      'должно быть ровно 100 мм',
      { x: vx + 1_500, y: vy + SCALE_BAR_LENGTH / 2 },
      400,
      'left',
    ),
  );
  items.push(
    label(
      fonts,
      'regular',
      'Печатать в масштабе 100 % («Фактический размер»). Отрезки — 100 мм ± 0,5 мм.',
      { x: 2_000, y: 26_500 },
      350,
      'left',
    ),
  );
  return { width, height, items };
}

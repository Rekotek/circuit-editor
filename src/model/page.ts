import type { Hmm } from '../units/index.ts';

export type PaperFormat = 'A4' | 'A5';
export type Orientation = 'portrait' | 'landscape';

export interface PageSize {
  readonly width: Hmm;
  readonly height: Hmm;
}

const PORTRAIT: Record<PaperFormat, PageSize> = {
  A4: { width: 21000, height: 29700 },
  A5: { width: 14800, height: 21000 },
};

export function pageSize(format: PaperFormat, orientation: Orientation): PageSize {
  const p = PORTRAIT[format];
  return orientation === 'portrait' ? p : { width: p.height, height: p.width };
}

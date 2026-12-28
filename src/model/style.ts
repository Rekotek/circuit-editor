import type { Hmm } from '../units/index.ts';

/** Stroke roles (SPEC §4). Thickness = base × role coefficient. */
export const STROKE_ROLES = ['wire', 'outline', 'pin', 'arrow', 'thin', 'thick'] as const;
export type StrokeRole = (typeof STROKE_ROLES)[number];

export interface LineStyle {
  /** Base line thickness, hundredths of a mm (default 0.35 mm). */
  readonly base: Hmm;
  readonly roles: Readonly<Record<StrokeRole, number>>;
  /** Junction dot diameter = base × this coefficient. */
  readonly junction: number;
}

export const DEFAULT_LINE_STYLE: LineStyle = {
  base: 35,
  // `thick`: the short (negative) plate of a cell, GOST 2.768.
  roles: { wire: 1, outline: 1, pin: 1, arrow: 1, thin: 0.5, thick: 2 },
  junction: 4,
};

export function withBase(style: LineStyle, base: Hmm): LineStyle {
  return { ...style, base };
}

export function strokeWidth(style: LineStyle, role: StrokeRole): number {
  return style.base * style.roles[role];
}

export function junctionDiameter(style: LineStyle): number {
  return style.base * style.junction;
}

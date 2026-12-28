import { splitDesignator } from './designators.ts';
import type { Doc, Part } from './document.ts';
import { partBounds } from './geometry.ts';

/**
 * Renumbering in GOST 2.702 order (ADR-037): "top to bottom, going from left to right" — the
 * leftmost column top to bottom, then the next column to the right. Numbers start at 1 for every
 * letter prefix. A chip package (ADR-018) takes its number from its first element in this walk;
 * element numbers stay. A designator edited into another shape is left alone, but its number
 * stays taken.
 */

/** Parts whose centres are this close in x (hundredths of a mm) stand in one column. */
export const COLUMN_TOLERANCE = 500;

const PLAIN = /^([A-Z]+)(\d+)$/;

interface Placed {
  readonly part: Part;
  readonly index: number;
  /** Twice the centre of the part's box: integers, no rounding. */
  readonly x2: number;
  readonly y2: number;
}

/** Parts with a designator in walk order: columns left to right, each top to bottom. */
export function walkOrder(doc: Doc): Part[] {
  const placed: Placed[] = doc.parts.flatMap((part, index) => {
    if (part.designator === null) return [];
    const b = partBounds(doc, part);
    return [{ part, index, x2: b.x0 + b.x1, y2: b.y0 + b.y1 }];
  });
  placed.sort((a, b) => a.x2 - b.x2 || a.y2 - b.y2 || a.index - b.index);
  const columns: Placed[][] = [];
  for (const p of placed) {
    const column = columns.at(-1);
    const start = column?.[0];
    if (column && start && p.x2 - start.x2 <= 2 * COLUMN_TOLERANCE) column.push(p);
    else columns.push([p]);
  }
  return columns.flatMap((c) =>
    c.sort((a, b) => a.y2 - b.y2 || a.x2 - b.x2 || a.index - b.index).map((p) => p.part),
  );
}

/** New designators by part id; parts not in the map keep theirs. */
export function renumbered(doc: Doc): Map<string, string> {
  // A numbered unit: a plain part, or a package of chip elements.
  const units = new Map<string, { letters: string; parts: { id: string; suffix: string }[] }>();
  const reserved = new Set<string>();
  for (const part of walkOrder(doc)) {
    const d = part.designator ?? '';
    const isElement = doc.symbols[part.symbol]?.unit !== undefined;
    const { pkg, n } = splitDesignator(d);
    const m = PLAIN.exec(pkg);
    if (!m?.[1] || isElement !== (n !== null)) {
      // Edited by hand: kept, and its package number stays taken.
      if (m) reserved.add(pkg);
      continue;
    }
    const key = isElement ? `pkg:${pkg}` : `part:${part.id}`;
    const unit = units.get(key) ?? { letters: m[1], parts: [] };
    unit.parts.push({ id: part.id, suffix: n === null ? '' : `.${n}` });
    units.set(key, unit);
  }
  const next = new Map<string, number>();
  const result = new Map<string, string>();
  for (const { letters, parts } of units.values()) {
    let n = next.get(letters) ?? 1;
    while (reserved.has(`${letters}${n}`)) n++;
    next.set(letters, n + 1);
    for (const p of parts) result.set(p.id, `${letters}${n}${p.suffix}`);
  }
  return result;
}

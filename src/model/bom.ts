import { splitDesignator } from './designators.ts';
import type { Doc, Part } from './document.ts';

/** One row of the "Компоненты и номиналы" block. */
export interface BomLine {
  readonly key: string;
  /** Part behind the row (its value is edited through the part), or null for a manual row. */
  readonly part: string | null;
  /** Manual row id, or null for a row taken from the schematic. */
  readonly row: string | null;
  readonly name: string;
  readonly value: string;
  /** Keys a stored order names this row by: every element of a chip package, else just `key`. */
  readonly keys: readonly string[];
}

function designatorKey(d: string): [string, number, string] {
  const m = /^(\D*)(\d+)(.*)$/.exec(d);
  return m ? [m[1] ?? '', Number(m[2]), m[3] ?? ''] : [d, Number.MAX_SAFE_INTEGER, ''];
}

function compareDesignators(a: string, b: string): number {
  const [pa, na, ra] = designatorKey(a);
  const [pb, nb, rb] = designatorKey(b);
  if (pa !== pb) return pa < pb ? -1 : 1;
  if (na !== nb) return na - nb;
  return ra < rb ? -1 : ra > rb ? 1 : 0;
}

/** Rows in the default order: parts by prefix and number (one row per chip package), then manual rows. */
function sortedLines(doc: Doc): { auto: BomLine[]; manual: BomLine[] } {
  // The elements of a chip make one row per package (ADR-018): DD1.1, DD1.2 → DD1.
  const pkgs = new Map<string, { part: Part; keys: string[] }>();
  const auto: { part: Part; name: string; keys: string[] }[] = [];
  for (const { p, full } of doc.parts
    .flatMap((p) => (p.designator === null ? [] : [{ p, full: p.designator }]))
    .sort((x, y) => compareDesignators(x.full, y.full))) {
    if (!doc.symbols[p.symbol]?.unit) {
      auto.push({ part: p, name: full, keys: [`p:${p.id}`] });
      continue;
    }
    const { pkg } = splitDesignator(full);
    const known = pkgs.get(pkg);
    if (known) {
      known.keys.push(`p:${p.id}`);
      continue;
    }
    const row = { part: p, name: pkg, keys: [`p:${p.id}`] };
    pkgs.set(pkg, row);
    auto.push(row);
  }
  return {
    auto: auto.map(({ part, name, keys }) => ({
      key: `p:${part.id}`,
      part: part.id,
      row: null,
      name,
      value: part.value,
      keys,
    })),
    manual: doc.bom.manual.map((r) => ({
      key: `r:${r.id}`,
      part: null,
      row: r.id,
      name: r.name,
      value: r.value,
      keys: [`r:${r.id}`],
    })),
  };
}

/**
 * Rows of the parts list (SPEC §3, ADR-034). By default every part with a designator, sorted by
 * prefix and number (R1, R2, R10, C1 → C1, R1, R2, R10), then the manual rows in their own order.
 * Net labels and ground have no designator and never get here. The elements of a chip give one
 * row named after the package; its value is the marking they share.
 *
 * Rows dragged by hand keep the stored order (`doc.bom.order`); a chip package finds its place by
 * any of its elements. A row the order does not name yet: a part goes before the nearest part
 * that follows it in the sort and already has a place (so a note under R1 stays under R1), else
 * right after the last part, else first; a manual row goes last.
 */
export function bomLines(doc: Doc): BomLine[] {
  const { auto, manual } = sortedLines(doc);
  const order = doc.bom.order;
  if (order.length === 0) return [...auto, ...manual];

  const rank = new Map(order.map((k, i) => [k, i] as const));
  const rankOf = (x: BomLine): number | undefined => {
    const found = x.keys.flatMap((k) => (rank.has(k) ? [rank.get(k) ?? 0] : []));
    return found.length === 0 ? undefined : Math.min(...found);
  };
  const ranked = [...auto, ...manual].flatMap((x) => {
    const r = rankOf(x);
    return r === undefined ? [] : [{ x, r }];
  });
  const result: BomLine[] = ranked.sort((a, b) => a.r - b.r).map(({ x }) => x);

  const placed = new Set(result);
  // Last to first: a part inserted here is already in place for the parts sorted before it.
  for (let i = auto.length - 1; i >= 0; i--) {
    const x = auto[i] as BomLine;
    if (placed.has(x)) continue;
    const next = auto.slice(i + 1).find((y) => placed.has(y));
    let at: number;
    if (next) at = result.indexOf(next);
    else {
      const lastPart = result.findLastIndex((y) => y.part !== null);
      at = lastPart + 1;
    }
    result.splice(at, 0, x);
    placed.add(x);
  }
  for (const x of manual) if (!placed.has(x)) result.push(x);
  return result;
}

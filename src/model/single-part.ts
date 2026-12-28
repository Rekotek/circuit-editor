import { newDocument, NO_LABEL_OFFSETS, type Doc } from './document.ts';
import type { SymbolDef } from './symbol.ts';
import type { Placement } from '../units/index.ts';

/** A document with one part and no title: the ghost under the cursor, the catalog icons and the approval sheet. */
export function singlePartDoc(
  sym: SymbolDef,
  at: Placement,
  labels: { designator: string | null; value: string },
): Doc {
  return {
    ...newDocument(),
    title: '',
    symbols: { [sym.id]: sym },
    parts: [{ id: 'single', symbol: sym.id, ...at, ...labels, labels: NO_LABEL_OFFSETS }],
  };
}

/** A document with several parts and no title: the ghost and the icon of a set of elements. */
export function partsDoc(
  parts: readonly {
    sym: SymbolDef;
    at: Placement;
    labels: { designator: string | null; value: string };
  }[],
): Doc {
  return {
    ...newDocument(),
    title: '',
    symbols: Object.fromEntries(parts.map((p) => [p.sym.id, p.sym])),
    parts: parts.map((p, i) => ({
      id: `part-${i}`,
      symbol: p.sym.id,
      ...p.at,
      ...p.labels,
      labels: NO_LABEL_OFFSETS,
    })),
  };
}

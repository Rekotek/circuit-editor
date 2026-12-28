import type { Doc } from './document.ts';

/** What can be selected in the editor. The parts list block is a single object with id "bom". */
export type SelKind = 'part' | 'wire' | 'text' | 'bom';

export interface SelItem {
  readonly kind: SelKind;
  readonly id: string;
}

export type Selection = readonly SelItem[];

export const BOM_ITEM: SelItem = { kind: 'bom', id: 'bom' };

export const sameItem = (a: SelItem, b: SelItem): boolean => a.kind === b.kind && a.id === b.id;

export const isSelected = (sel: Selection, item: SelItem): boolean =>
  sel.some((s) => sameItem(s, item));

/** Shift+click: add the item, or remove it when it is already selected. */
export function toggleItem(sel: Selection, item: SelItem): Selection {
  return isSelected(sel, item) ? sel.filter((s) => !sameItem(s, item)) : [...sel, item];
}

export const idsOf = (sel: Selection, kind: SelKind): Set<string> =>
  new Set(sel.filter((s) => s.kind === kind).map((s) => s.id));

/** Drop items that no longer exist (after undo, redo or a delete). */
export function validSelection(doc: Doc, sel: Selection): Selection {
  const next = sel.filter((s) => {
    switch (s.kind) {
      case 'part':
        return doc.parts.some((p) => p.id === s.id);
      case 'wire':
        return doc.wires.some((w) => w.id === s.id);
      case 'text':
        return doc.texts.some((t) => t.id === s.id);
      case 'bom':
        return doc.bom.visible;
    }
  });
  return next.length === sel.length ? sel : next;
}

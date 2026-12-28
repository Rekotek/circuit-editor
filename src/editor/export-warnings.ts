import type { Doc } from '../model/document.ts';
import { boundsLevel, outOfBounds, type Box } from '../model/warnings.ts';
import type { DocumentLayout } from '../scene/document-scene.ts';

/** What the author should look at before printing (SPEC §4: export warns, the PDF is still made). */
export interface ExportWarnings {
  /** Objects that leave the sheet: they will be cut off. */
  readonly offPage: readonly Box[];
  /** Objects over the margins: they may fall into the printer's unprintable area. */
  readonly offMargin: readonly Box[];
  /** Text blocks whose text does not fit. */
  readonly overflowing: readonly string[];
}

export function exportWarnings(doc: Doc, layout: DocumentLayout): ExportWarnings {
  const boxes = outOfBounds(doc);
  // Laid-out text: labels of parts and the parts list (their size needs font metrics).
  const laidOut = [
    ...layout.labels.map((l) => l.box),
    ...(layout.bom ? [layout.bom] : []),
    layout.title,
  ];
  for (const box of laidOut) {
    const level = boundsLevel(doc, box);
    if (level !== 'ok') boxes.push({ box, level });
  }
  return {
    offPage: boxes.filter((b) => b.level === 'page').map((b) => b.box),
    offMargin: boxes.filter((b) => b.level === 'margin').map((b) => b.box),
    overflowing: layout.overflowing,
  };
}

export function hasWarnings(w: ExportWarnings): boolean {
  return w.offPage.length + w.offMargin.length + w.overflowing.length > 0;
}

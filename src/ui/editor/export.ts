import type { Doc } from '../../model/document.ts';
import { singlePagePdf, twoUpPdf } from '../../render-pdf/index.ts';
import { controlSheetScene, documentScene, type FontSet } from '../../scene/index.ts';
import { downloadBlob } from '../download.ts';
import { ui } from '../strings.ts';

export type ExportMode = 'single' | 'two-up' | 'control';

export interface ExportOptions {
  readonly mode: ExportMode;
  /** "For the pupil": no values (ADR-014). The document itself is not changed. */
  readonly student: boolean;
  /** "Two copies": draw the cut mark between the copies (ADR-036). Default on. */
  readonly cutMark?: boolean;
}

/** PDF of the document: the same scene as on screen, independent of zoom and pan. */
export function exportPdf(doc: Doc, fonts: FontSet, o: ExportOptions): Promise<Uint8Array> {
  if (o.mode === 'control') {
    return singlePagePdf(controlSheetScene(fonts), fonts, { title: ui.editor.controlSheet });
  }
  const scene = documentScene(doc, fonts, { student: o.student });
  const opts = { title: doc.title };
  return o.mode === 'single'
    ? singlePagePdf(scene, fonts, opts)
    : twoUpPdf(scene, fonts, { ...opts, cutMark: o.cutMark ?? true });
}

export function pdfFileName(doc: Doc, o: ExportOptions): string {
  if (o.mode === 'control') return `${ui.editor.controlSheet}.pdf`;
  const variant = o.student ? ` — ${ui.editor.studentFile}` : '';
  const copies = o.mode === 'two-up' ? ` — ${ui.editor.twoUpFile}` : '';
  return `${doc.title}${variant}${copies}.pdf`;
}

export function download(bytes: Uint8Array, name: string): void {
  downloadBlob(new Blob([bytes.slice().buffer], { type: 'application/pdf' }), name);
}

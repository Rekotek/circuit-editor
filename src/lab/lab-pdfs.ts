import { ALL_SYMBOLS } from '../catalog/index.ts';
import { multiPagePdf, singlePagePdf, twoUpPdf } from '../render-pdf/index.ts';
import { approvalSheetScenes, controlSheetScene, type FontSet } from '../scene/index.ts';
import { labScene } from './lab-scene.ts';

/** The stage-0 PDFs: one table for the /lab buttons, the e2e test and scripts/make-pdfs.ts. */
export const LAB_PDFS = [
  {
    id: 'single',
    file: 'ecde-lab-a5.pdf',
    make: (fonts: FontSet, base?: number) =>
      singlePagePdf(labScene(fonts, base), fonts, { title: 'ECDE lab A5' }),
  },
  {
    id: 'twoUp',
    file: 'ecde-lab-2xa5-on-a4.pdf',
    make: (fonts: FontSet, base?: number) =>
      twoUpPdf(labScene(fonts, base), fonts, { title: 'ECDE lab 2×A5' }),
  },
  {
    id: 'control',
    file: 'ecde-control-sheet.pdf',
    make: (fonts: FontSet) =>
      singlePagePdf(controlSheetScene(fonts), fonts, { title: 'ECDE control sheet' }),
  },
  {
    id: 'approval',
    file: 'ecde-symbol-approval.pdf',
    make: (fonts: FontSet) =>
      multiPagePdf(approvalSheetScenes(ALL_SYMBOLS, fonts), fonts, {
        title: 'ECDE symbol approval sheet',
      }),
  },
] as const;

export type LabPdfId = (typeof LAB_PDFS)[number]['id'];

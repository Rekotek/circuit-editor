// Writes the test PDFs to a directory (default: ./out) for viewing and printing.
// Stage 0: the /lab download buttons, plus the card with the whole font embedded (ADR-007).
// Stage 1: the battery → switch → lamp circuit as one card and as two copies on A4.
// Stage 4: the symbol approval sheet (in LAB_PDFS) and the three example cards.
// Stage 2: the demo card with every stage 2 symbol, as it is and for the pupil (two copies).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAB_PDFS } from '../src/lab/lab-pdfs.ts';
import { labScene } from '../src/lab/lab-scene.ts';
import { singlePagePdf, twoUpPdf } from '../src/render-pdf/index.ts';
import { documentScene } from '../src/scene/index.ts';
import { EXAMPLES } from '../src/examples/index.ts';
import { circuitDoc, stage2Doc } from '../src/test-support/fixtures.ts';
import { loadTestFonts } from '../src/test-support/fonts.ts';

const out = process.argv[2] ?? 'out';
mkdirSync(out, { recursive: true });
const fonts = loadTestFonts();

const files: [string, Uint8Array][] = await Promise.all([
  ...LAB_PDFS.map(async (pdf) => [pdf.file, await pdf.make(fonts)] as [string, Uint8Array]),
  singlePagePdf(labScene(fonts), fonts, { title: 'ECDE lab A5', subset: false }).then(
    (b) => ['ecde-lab-a5-full-font.pdf', b] as [string, Uint8Array],
  ),
  singlePagePdf(documentScene(circuitDoc(), fonts), fonts, { title: 'ECDE stage 1' }).then(
    (b) => ['ecde-stage1-card.pdf', b] as [string, Uint8Array],
  ),
  twoUpPdf(documentScene(circuitDoc(), fonts), fonts, { title: 'ECDE stage 1' }).then(
    (b) => ['ecde-stage1-2xa5-on-a4.pdf', b] as [string, Uint8Array],
  ),
  singlePagePdf(documentScene(stage2Doc(), fonts), fonts, { title: 'ECDE stage 2' }).then(
    (b) => ['ecde-stage2-card.pdf', b] as [string, Uint8Array],
  ),
  twoUpPdf(documentScene(stage2Doc(), fonts, { student: true }), fonts, {
    title: 'ECDE stage 2, pupil',
  }).then((b) => ['ecde-stage2-pupil-2xa5-on-a4.pdf', b] as [string, Uint8Array]),
  ...EXAMPLES.flatMap((e) => {
    const scene = documentScene(e.build(), fonts);
    const title = `ECDE example ${e.file}`;
    return [
      singlePagePdf(scene, fonts, { title }).then(
        (b) => [`ecde-example-${e.file}-card.pdf`, b] as [string, Uint8Array],
      ),
      twoUpPdf(scene, fonts, { title }).then(
        (b) => [`ecde-example-${e.file}-2xa5-on-a4.pdf`, b] as [string, Uint8Array],
      ),
    ];
  }),
]);
for (const [name, bytes] of files) {
  writeFileSync(join(out, name), bytes);
  console.log(name, bytes.length);
}

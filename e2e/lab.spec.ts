import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { LAB_PDFS } from '../src/lab/lab-pdfs.ts';
import { labScene } from '../src/lab/lab-scene.ts';
import { SVG_FONT_FAMILY } from '../src/render-svg/font-face.ts';
import { textOutlines } from '../src/scene/index.ts';
import { loadTestFonts } from '../src/test-support/fonts.ts';
import { inspectPdf } from '../src/test-support/pdf-inspect.ts';
import type { MeasureReport } from '../src/ui/measure.ts';
import { ui } from '../src/ui/strings.ts';
import { apply, hmmToMm } from '../src/units/index.ts';

const OUT = 'test-results/stage0';
mkdirSync(OUT, { recursive: true });

const fonts = loadTestFonts();

async function openLab(page: Page): Promise<void> {
  await page.goto('/lab');
  await expect(page.getByTestId('lab-svg')).toBeVisible();
}

test('GET /api/health answers from the Worker', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true, service: 'ecde' });
});

test('/lab, text as SVG <text> with @font-face: widths vs layout', async ({
  page,
  browserName,
}) => {
  await openLab(page);
  await page.getByTestId('mode-font').check();
  await expect(page.getByTestId('measure-summary')).toBeVisible();
  const report = JSON.parse(
    (await page.getByTestId('measure-json').textContent()) ?? '{}',
  ) as MeasureReport;
  writeFileSync(`${OUT}/measure-${browserName}.json`, JSON.stringify(report, null, 2));
  await page.getByTestId('lab-svg').screenshot({ path: `${OUT}/lab-font-${browserName}.png` });

  // The web font really is used (a fallback font would give large deltas).
  const family = `16px '${SVG_FONT_FAMILY}'`;
  expect(await page.evaluate((f) => document.fonts.check(f), family)).toBe(true);
  expect(report.lines.length).toBeGreaterThan(20);
  // Measurement only: the decision (ADR-006) is taken from these numbers, see DECISIONS.md.
  console.log(
    `[${browserName}] <text>: max |Δwidth| = ${report.maxDeltaMm.toFixed(4)} mm, max |Δglyph| = ${report.maxGlyphDeltaMm.toFixed(4)} mm`,
  );
});

test('/lab, text as glyph outlines (chosen, ADR-006)', async ({ page, browserName }) => {
  await openLab(page);
  // Outlines are the default text mode.
  await expect(page.getByTestId('mode-outline')).toBeChecked();
  const svg = page.getByTestId('lab-svg');
  await expect(svg).toHaveAttribute('data-text-mode', 'outline');
  expect(await svg.locator('text').count()).toBe(0);

  // Expected ink box of every line: fontkit glyph boxes through the same placement the renderer uses.
  const expectedBoxes = labScene(fonts).items.flatMap((p) => {
    if (p.kind !== 'text') return [];
    const corners = textOutlines(fonts, p)
      .filter((g) => g.d !== '')
      .flatMap((g) => {
        const box = fonts[p.font].fk.getGlyph(g.glyphId).path.bbox;
        return [
          apply(g.transform, { x: box.minX, y: box.minY }),
          apply(g.transform, { x: box.maxX, y: box.maxY }),
        ];
      });
    if (corners.length === 0) return [];
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    return [
      {
        text: p.line.text,
        glyphs: corners.length / 2,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
      },
    ];
  });
  const screenBoxes = await svg.locator('g[data-text]').evaluateAll((groups) =>
    groups
      .filter((g) => g.querySelector('path'))
      .map((g) => {
        const b = (g as SVGGraphicsElement).getBBox();
        return {
          text: g.getAttribute('data-text') ?? '',
          glyphs: g.querySelectorAll('path').length,
          minX: b.x,
          maxX: b.x + b.width,
          minY: b.y,
          maxY: b.y + b.height,
        };
      }),
  );
  expect(screenBoxes).toHaveLength(expectedBoxes.length);
  let worst = 0;
  screenBoxes.forEach((b, i) => {
    const e = expectedBoxes[i]!;
    expect(b.text).toBe(e.text);
    expect(b.glyphs).toBe(e.glyphs);
    worst = Math.max(
      worst,
      ...(['minX', 'maxX', 'minY', 'maxY'] as const).map((key) => Math.abs(b[key] - e[key])),
    );
  });
  console.log(`[${browserName}] outlines: max |Δ ink box| = ${hmmToMm(worst).toFixed(4)} mm`);
  writeFileSync(
    `${OUT}/outline-${browserName}.json`,
    JSON.stringify({ worstMm: hmmToMm(worst), lines: screenBoxes.length }, null, 2),
  );
  expect(hmmToMm(worst)).toBeLessThanOrEqual(0.01);
  await svg.screenshot({ path: `${OUT}/lab-outline-${browserName}.png` });
  await page.screenshot({ path: `${OUT}/lab-page-${browserName}.png`, fullPage: true });
});

test('PDF downloads equal the PDFs built in Node byte for byte', async ({ page, browserName }) => {
  await openLab(page);
  for (const pdf of LAB_PDFS) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: ui.pdfs[pdf.id] }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(pdf.file);
    const path = `${OUT}/${browserName}-${pdf.file}`;
    await download.saveAs(path);
    const bytes = new Uint8Array(readFileSync(path));
    const expected = await pdf.make(fonts);
    expect(
      Buffer.from(bytes).equals(Buffer.from(expected)),
      `${pdf.file} differs from Node build`,
    ).toBe(true);
    const [info] = await inspectPdf(bytes);
    expect(info!.texts.length).toBeGreaterThan(0);
  }
});

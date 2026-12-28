// Renders PDFs to opaque PNGs for visual checks (macOS only: uses sips / CoreGraphics).
// sips leaves the page transparent; the result is composited onto white with Playwright,
// otherwise black lines vanish in dark-themed image viewers.
// Usage: node scripts/pdf-png.ts <out-dir> <file.pdf>...
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';

const [outDir, ...pdfs] = process.argv.slice(2);
if (!outDir || pdfs.length === 0)
  throw new Error('usage: node scripts/pdf-png.ts <out-dir> <file.pdf>...');
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const pdf of pdfs) {
  const name = basename(pdf, '.pdf');
  const tmp = join(outDir, `${name}.transparent.png`);
  execFileSync('sips', ['-s', 'format', 'png', '-Z', '1600', pdf, '--out', tmp], {
    stdio: 'ignore',
  });
  const src = `data:image/png;base64,${readFileSync(tmp).toString('base64')}`;
  await page.setContent(
    `<body style="margin:0;background:#fff"><img id="i" src="${src}" style="display:block"></body>`,
  );
  await page.locator('#i').screenshot({ path: join(outDir, `${name}.png`), omitBackground: false });
  rmSync(tmp);
  console.log(join(outDir, `${name}.png`));
}
await browser.close();

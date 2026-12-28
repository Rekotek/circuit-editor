import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { OPEN_BY_DEFAULT, SECTIONS } from '../src/catalog/index.ts';
import { EXAMPLES } from '../src/examples/index.ts';
import { netFinder, pinKey } from '../src/model/connectivity.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import { singlePagePdf } from '../src/render-pdf/index.ts';
import { documentScene } from '../src/scene/index.ts';
import { loadTestFonts } from '../src/test-support/fonts.ts';
import { ui } from '../src/ui/strings.ts';
import '../src/ui/editor/debug-hook.ts';
import { clickAt, exportBytes, getDoc, open, openDoc, pin, place, watchErrors } from './helpers.ts';

const OUT = 'test-results/stage4';
mkdirSync(OUT, { recursive: true });

test('catalog search: synonyms, sections, keys stay in the field', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const search = page.getByTestId('catalog-search');
  // Every section is shown before a query.
  for (const title of Object.values(ui.editor.catalogSections))
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();

  await search.fill('пищалка');
  await expect(page.getByTestId('catalog-buzzer')).toBeVisible();
  await expect(page.getByTestId('catalog-lamp')).toHaveCount(0);
  await expect(page.locator('.catalog button')).toHaveCount(1);

  // W, R, J typed into the field are text, not editor keys.
  await search.fill('');
  await search.pressSequentially('wrj');
  await expect(search).toHaveValue('wrj');
  await expect(page.getByTestId('tool-wire')).not.toHaveClass(/active/);
  await expect(page.getByTestId('catalog-empty')).toHaveText(ui.editor.catalogEmpty);

  await search.fill('SHCP');
  await expect(page.locator('.catalog button')).toHaveCount(1);
  await expect(page.getByTestId('catalog-ic-74hc595')).toBeVisible();
  await search.fill('pīkstulis');
  await expect(page.getByTestId('catalog-buzzer')).toBeVisible();
  expect(errors).toEqual([]);
});

test('catalog sections fold, most used first, the choice survives a reload', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const headers = page.locator('[data-testid^="catalog-section-"] > .title');
  await expect(headers).toHaveText(SECTIONS.map((s) => ui.editor.catalogSections[s.id]));
  // Only the most used sections are open at first.
  const expanded = SECTIONS.map((s) => OPEN_BY_DEFAULT.includes(s.id).toString());
  for (const [i, s] of SECTIONS.entries())
    await expect(page.getByTestId(`catalog-section-${s.id}`)).toHaveAttribute(
      'aria-expanded',
      expanded[i]!,
    );
  await expect(page.getByTestId('catalog-resistor')).toBeVisible();
  await expect(page.getByTestId('catalog-npn')).toBeVisible();
  await expect(page.getByTestId('catalog-battery-pack')).toHaveCount(0);

  // The most used parts lead their sections.
  await expect(page.locator('.catalog button').first()).toHaveAttribute(
    'data-testid',
    'catalog-resistor',
  );

  // Fold the resistors, unfold the power: kept after a reload.
  await page.getByTestId('catalog-section-passive').click();
  await expect(page.getByTestId('catalog-resistor')).toHaveCount(0);
  // The header keeps the focus after the click: Space is the editor's (ADR-027), not a click.
  await page.keyboard.press('Space');
  await expect(page.getByTestId('catalog-section-passive')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await page.getByTestId('catalog-section-power').click();
  await expect(page.getByTestId('catalog-battery-pack')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('catalog-battery-pack')).toBeVisible();
  await expect(page.getByTestId('catalog-section-passive')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(page.getByTestId('catalog-resistor')).toHaveCount(0);

  // A query finds a part in a folded section; clearing it folds the section again.
  const search = page.getByTestId('catalog-search');
  await search.fill('attiny');
  await expect(page.getByTestId('catalog-ic-attiny85')).toBeVisible();
  await expect(headers).toHaveText([ui.editor.catalogSections.module]);
  await search.fill('');
  await expect(page.getByTestId('catalog-ic-attiny85')).toHaveCount(0);
  await expect(page.getByTestId('catalog-resistor')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an IC from the catalog: placed, turned, wired by pin number', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByTestId('catalog-search').fill('555');
  await place(page, 'ic-ne555', { x: 6000, y: 7000 });
  await page.getByTestId('catalog-search').fill('резистор');
  await place(page, 'resistor', { x: 12000, y: 4000 });
  let d = await getDoc(page);
  expect(d.parts.map((p) => p.designator)).toEqual(['DA1', 'R1']);
  expect(d.parts[0]?.value).toBe('NE555');
  expect(d.symbols['ic-ne555']?.pins.length).toBe(8);

  // OUT is pin 3: a wire from it to the resistor.
  await page.getByTestId('tool-wire').click();
  await clickAt(page, await pin(page, 'DA1', '3'));
  await clickAt(page, await pin(page, 'R1', '1'));
  await page.keyboard.press('Escape');
  d = await getDoc(page);
  const net = netFinder(d);
  const [ic, r] = d.parts;
  expect(net(pinKey(ic!.id, '3'))).toBe(net(pinKey(r!.id, '1')));
  expect(net(pinKey(ic!.id, '3'))).not.toBe(net(pinKey(ic!.id, '7')));
  expect(checkInvariants(d)).toEqual([]);

  // Turned by 90°: the wire still ends on pin 3.
  await page.getByTestId('tool-select').click();
  await clickAt(page, { x: 6000, y: 7000 });
  await page.keyboard.press('KeyR');
  d = await getDoc(page);
  expect(d.parts[0]?.rotation).toBe(90);
  expect(checkInvariants(d)).toEqual([]);
  await page.screenshot({ path: `${OUT}/ic-turned-${browserName}.png` });
  expect(errors).toEqual([]);
});

test('the example cards are in «Мои схемы», open in the editor and export without warnings', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  const fonts = loadTestFonts();
  for (const e of EXAMPLES) {
    const expected = e.build();
    await page.goto(`/?q=${encodeURIComponent(expected.title)}`);
    await expect(page.getByTestId('doc-row').filter({ hasText: expected.title })).toHaveCount(1);
    await openDoc(page, e.id);
    expect(await getDoc(page)).toEqual(expected);
    // Nothing to warn about: the export starts at once, and is the PDF made in Node.
    const bytes = await exportBytes(page, 'export-single');
    await expect(page.getByTestId('export-warnings')).toHaveCount(0);
    const node = await singlePagePdf(documentScene(expected, fonts), fonts, {
      title: expected.title,
    });
    expect(Buffer.from(bytes).equals(Buffer.from(node))).toBe(true);
    await page.screenshot({ path: `${OUT}/${e.file}-${browserName}.png` });
  }
  expect(errors).toEqual([]);
});

import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { netFinder, netsOf, wireKey } from '../src/model/connectivity.ts';
import { DOC_SCHEMA_VERSION, type Doc } from '../src/model/document.ts';
import { checkInvariants } from '../src/model/invariants.ts';
import { busBranchDoc, circuitDoc, stage2Doc } from '../src/test-support/fixtures.ts';
import { inspectPdf } from '../src/test-support/pdf-inspect.ts';
import { ui } from '../src/ui/strings.ts';
import '../src/ui/editor/debug-hook.ts';
import {
  clickAt,
  client,
  dragTo,
  exportBytes,
  openExportMenu,
  getDoc,
  open,
  pin,
  place,
  watchErrors,
  openWith,
  openSheetStyle,
} from './helpers.ts';

const OUT = 'test-results/stage2';
mkdirSync(OUT, { recursive: true });

/** Put a document on the server and open it in the editor. */
async function loadDraft(page: Page, doc: unknown): Promise<void> {
  await openWith(page, doc);
}

const sameNet = (d: Doc, ...wires: string[]): boolean => {
  const net = netFinder(d);
  return new Set(wires.map((w) => net(wireKey(w)))).size === 1;
};

test('wires by mouse: crossing, touch, T-branch, node tool, context menu, branch delete', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);

  // Two wires crossing: W, click, click, double click.
  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 4000, y: 8000 });
  await clickAt(page, { x: 12000, y: 8000 });
  await clickAt(page, { x: 12000, y: 8000 });
  await clickAt(page, { x: 8000, y: 5000 });
  await clickAt(page, { x: 8000, y: 11000 });
  await clickAt(page, { x: 8000, y: 11000 });
  let d = await getDoc(page);
  expect(d.wires).toHaveLength(2);
  expect(sameNet(d, d.wires[0]!.id, d.wires[1]!.id)).toBe(false);
  await expect(page.getByTestId('touch')).toHaveCount(0);
  await expect(page.getByTestId('free-end')).toHaveCount(4);

  // A wire that only touches the first one (ends on its end point by a free click elsewhere first).
  await clickAt(page, { x: 14000, y: 5000 });
  await clickAt(page, { x: 14000, y: 8000 });
  await clickAt(page, { x: 14000, y: 8000 });
  await page.keyboard.press('Escape');
  d = await getDoc(page);
  // The third wire's end is at (14000, 8000); the first wire ends at (12000, 8000): no touch yet.
  expect(d.wires).toHaveLength(3);

  // T-branch: a new wire from empty space ends on the horizontal wire.
  await page.keyboard.press('KeyW');
  await clickAt(page, { x: 6000, y: 11000 });
  await clickAt(page, { x: 6000, y: 8000 });
  d = await getDoc(page);
  expect(d.nodes).toHaveLength(1);
  expect(d.nodes[0]!.at).toEqual({ x: 6000, y: 8000 });
  expect(d.wires).toHaveLength(5);
  await page.keyboard.press('Escape');

  // The node tool on the crossing: four branches in one net.
  await page.keyboard.press('KeyJ');
  await expect(page.getByTestId('tool-junction')).toHaveClass(/active/);
  await clickAt(page, { x: 8000, y: 8000 });
  d = await getDoc(page);
  expect(d.nodes).toHaveLength(2);
  expect(checkInvariants(d)).toEqual([]);
  // A click where nothing meets is refused with a message.
  await clickAt(page, { x: 16000, y: 12000 });
  await expect(page.getByRole('status')).toHaveText(ui.editor.errors['nothing-to-join']);
  await page.keyboard.press('Escape');

  // Context menu: a lamp whose pin lies on a wire end is a touch until "Поставить узел".
  await place(page, 'lamp', { x: 15000, y: 5000 });
  await expect(page.getByTestId('touch')).toHaveCount(1);
  await page.getByTestId('canvas').screenshot({ path: `${OUT}/touch-${browserName}.png` });
  await clickAt(page, await pin(page, 'HL1', '1'), { button: 'right' });
  await page.getByTestId('menu-junction').click();
  await expect(page.getByTestId('touch')).toHaveCount(0);
  d = await getDoc(page);
  expect(d.wires.some((w) => w.b.kind === 'pin' || w.a.kind === 'pin')).toBe(true);

  // Deleting the T-branch: its node goes, the split wire is one again.
  const branch = d.wires.find((w) =>
    [w.a, w.b].some((e) => e.kind === 'free' && e.at.x === 6000 && e.at.y === 11000),
  )!;
  expect(branch).toBeDefined();
  await clickAt(page, { x: 6000, y: 9500 });
  await expect(page.getByTestId('selected-wire')).toHaveCount(1);
  await page.keyboard.press('Delete');
  d = await getDoc(page);
  expect(d.nodes).toHaveLength(1);
  expect(d.wires.some((w) => w.id === branch.id)).toBe(false);
  expect(checkInvariants(d)).toEqual([]);
  await page.getByTestId('canvas').screenshot({ path: `${OUT}/wires-${browserName}.png` });
  expect(errors).toEqual([]);
});

test('rubber band, group drag, Mod+D, Mod+C/V, Shift+click, undo', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await loadDraft(page, circuitDoc());
  const nets = netsOf(await getDoc(page));

  await dragTo(page, { x: 8500, y: 3500 }, { x: 17000, y: 9000 });
  await expect(page.getByTestId('group-count')).toHaveText(ui.editor.group(3));
  await expect(page.getByTestId('selected-box')).toHaveCount(2);

  // Drag the group by the lamp: one history step, nets kept.
  await dragTo(page, { x: 15000, y: 7500 }, { x: 15500, y: 8000 });
  let d = await getDoc(page);
  expect(d.parts.find((p) => p.id === 'sa1')).toMatchObject({ x: 10500, y: 5500 });
  expect(netsOf(d)).toEqual(nets);
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect(await getDoc(page)).toEqual(circuitDoc());

  await page.keyboard.press('ControlOrMeta+KeyD');
  d = await getDoc(page);
  expect(d.parts.map((p) => p.designator)).toEqual(['GB1', 'SA1', 'HL1', null, 'SA2', 'HL2']);
  const [sa2, hl2] = d.parts.slice(-2).map((p) => p.id);
  expect(netsOf(d)).toContainEqual([`${hl2}:1`, `${sa2}:2`].sort());
  expect(checkInvariants(d)).toEqual([]);

  await page.keyboard.press('ControlOrMeta+KeyC');
  await page.keyboard.press('ControlOrMeta+KeyV');
  d = await getDoc(page);
  expect(d.parts.map((p) => p.designator).slice(-2)).toEqual(['SA3', 'HL3']);

  // Shift+click removes one item from the selection and adds another.
  await page.keyboard.press('Escape');
  await clickAt(page, { x: 5000, y: 7500 });
  const c = await client(page, { x: 10000, y: 4900 });
  await page.keyboard.down('Shift');
  await page.mouse.click(c.x, c.y);
  await page.keyboard.up('Shift');
  await expect(page.getByTestId('group-count')).toHaveText(ui.editor.group(2));
  await page.keyboard.press('Delete');
  d = await getDoc(page);
  expect(d.parts.some((p) => p.id === 'gb1' || p.id === 'sa1')).toBe(false);
  expect(checkInvariants(d)).toEqual([]);
  expect(errors).toEqual([]);
});

test('teaching layout: title, text block, parts list, pupil PDF; everything survives a reload', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await loadDraft(page, circuitDoc());
  await place(page, 'resistor', { x: 10000, y: 9000 });

  // Title is required; language switches the generated strings.
  await page.getByTestId('title-input').fill('');
  await page.getByTestId('title-input').press('Enter');
  await expect(page.getByRole('alert')).toHaveText(ui.editor.errors['title-empty']);
  await page.getByTestId('title-input').fill('Мигалка');
  await page.getByTestId('title-input').press('Enter');
  await page.getByTestId('subtitle-input').fill('Nodarbība 3');
  await page.getByTestId('subtitle-input').press('Enter');
  await openSheetStyle(page);
  await page.getByTestId('label-size-input').fill('4');
  await page.getByTestId('label-size-input').press('Enter');
  await page.getByTestId('bom-visible').check();
  let d = await getDoc(page);
  expect(d).toMatchObject({ title: 'Мигалка', subtitle: 'Nodarbība 3' });
  expect(d.text.labelSize).toBe(400);
  expect(d.bom.visible).toBe(true);

  // Text block: the tool, then multi-line text in the properties panel.
  const question = 'Как работает эта схема?\nKā darbojas šī shēma?\nR1 = 220 Ω';
  await page.getByTestId('tool-text').click();
  await clickAt(page, { x: 9000, y: 11750 });
  await page.getByTestId('text-input').fill(question);
  await clickAt(page, { x: 19500, y: 1500 }); // a click on the canvas commits the field
  d = await getDoc(page);
  expect(d.texts[0]!.text).toBe(question);

  // The value typed in the list row is the part's value.
  await clickAt(page, { x: 2000, y: 10500 });
  await expect(page.getByTestId('bom-value-R1')).toHaveValue('1к');
  await page.getByTestId('bom-value-R1').fill('220 Ω');
  await page.getByTestId('bom-value-R1').press('Enter');
  d = await getDoc(page);
  expect(d.parts.find((p) => p.designator === 'R1')!.value).toBe('220 Ω');
  // Ω button in the part's value field.
  await page.keyboard.press('Escape');
  await clickAt(page, { x: 15000, y: 7500 });
  await page.getByTestId('value-input').fill('6 В 3 ');
  await page.getByTestId('insert-Ω').click();
  expect((await getDoc(page)).parts.find((p) => p.id === 'hl1')!.value).toBe('6 В 3 Ω');
  await clickAt(page, { x: 19500, y: 13500 }); // empty space: nothing selected, sheet properties
  await page.getByTestId('canvas').screenshot({ path: `${OUT}/card-${browserName}.png` });

  // PDF as it is, then for the pupil.
  const texts = async (button: string) =>
    (await inspectPdf(await exportBytes(page, button)))[0]!.texts.map((t) => t.str);
  const full = await texts('export-single');
  expect(full).toEqual(
    expect.arrayContaining([
      'Мигалка',
      'Nodarbība 3',
      'R1 — 220 Ω',
      '220 Ω',
      ...question.split('\n'),
    ]),
  );
  expect(full).toContain('Компоненты и номиналы');
  const beforePupil = await getDoc(page);
  await openExportMenu(page);
  await page.getByTestId('student').check();
  // The checkbox does not close the menu; Esc does, and the editor's keys work again.
  await expect(page.getByTestId('export-single')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.keyboard.press('KeyW');
  await expect(page.getByTestId('tool-wire')).toHaveClass(/active/);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tool-select')).toHaveClass(/active/);
  const pupil = await texts('export-single');
  expect(pupil).toEqual(expect.arrayContaining(['R1 —', 'R1', ...question.split('\n')]));
  expect(pupil).not.toContain('R1 — 220 Ω');
  expect(pupil).not.toContain('220 Ω');
  expect(pupil).not.toContain('4,5 В');
  // The pupil variant is an export setting: the document is the same.
  expect(await getDoc(page)).toEqual(beforePupil);
  await page.getByTestId('preview').click();
  await expect(page.getByTestId('preview-student')).toBeChecked();
  await page.getByTestId('preview-svg').screenshot({ path: `${OUT}/pupil-${browserName}.png` });
  await page.getByTestId('preview-two-up').check();
  await page.getByTestId('preview-svg').screenshot({ path: `${OUT}/pupil-2up-${browserName}.png` });
  // Esc closes the preview even with the focus on a radio button.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('preview-svg')).toHaveCount(0);

  // Latvian heading.
  await page.getByTestId('lang-select').selectOption('lv');
  // The heading may wrap in a narrow block: look at the words.
  expect((await texts('export-single')).join(' ')).toContain('nominālvērtības');
  const [control] = await inspectPdf(await exportBytes(page, 'export-control'));
  expect(control!.widthMm).toBeCloseTo(210, 2);
  expect(control!.heightMm).toBeCloseTo(297, 2);

  // Reload: text, title, list and sizes are all there.
  const before = await getDoc(page);
  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.saved, { timeout: 5000 });
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  expect(await getDoc(page)).toEqual(before);
  expect((await getDoc(page)).texts[0]!.text).toBe(question);
  expect(errors).toEqual([]);
});

test('text block formatting: bold, italic, alignment; undo; reload (ADR-025)', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  // A schema 2 document: its block comes in plain and left-aligned.
  const v3 = stage2Doc();
  await loadDraft(page, {
    ...v3,
    schema: 2,
    texts: v3.texts.map(({ id, x, y, w, h, text }) => ({ id, x, y, w, h, text })),
  });
  expect((await getDoc(page)).texts[0]).toMatchObject({
    align: 'left',
    bold: false,
    italic: false,
  });
  await clickAt(page, { x: 19000, y: 5300 }); // inside block t1, clear of the parts
  const bold = page.getByTestId('text-bold');
  const italic = page.getByTestId('text-italic');
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('text-align-left')).toHaveAttribute('aria-pressed', 'true');

  // Typed text is kept when a format button is pressed straight from the field.
  const text = 'Как работает эта схема?\nЧто изменится, если R1 заменить на 1 кΩ? И ещё?';
  await page.getByTestId('text-input').fill(text);
  await bold.click();
  expect((await getDoc(page)).texts[0]).toMatchObject({ text, bold: true });
  await italic.click();
  await page.getByTestId('text-align-right').click();
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await expect(italic).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('text-align-right')).toHaveAttribute('aria-pressed', 'true');
  expect((await getDoc(page)).texts[0]).toMatchObject({ align: 'right', bold: true, italic: true });
  await page.getByTestId('canvas').screenshot({ path: `${OUT}/text-format-${browserName}.png` });

  // The PDF draws the block in Bold Italic, each line ending at the block's right edge (200 mm).
  const [pdf] = await inspectPdf(await exportBytes(page, 'export-single'));
  const drawn = pdf!.texts.filter((t) => /NotoSans-BoldItalic$/.test(t.font));
  expect(drawn.map((t) => t.str).join(' ')).toBe(text.replaceAll('\n', ' '));
  for (const t of drawn) expect(t.origin.x + t.widthMm, t.str).toBeCloseTo(200, 1);

  // One undo step per button.
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect((await getDoc(page)).texts[0]).toMatchObject({ align: 'left', bold: true, italic: true });
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect((await getDoc(page)).texts[0]).toMatchObject({ align: 'left', bold: true, italic: false });
  await expect(italic).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('text-align-center').click();

  // Reload: the server has schema 3 with the formatting.
  const before = await getDoc(page);
  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.saved, { timeout: 5000 });
  await page.reload();
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
  const after = await getDoc(page);
  expect(after).toEqual(before);
  expect(after.schema).toBe(DOC_SCHEMA_VERSION);
  expect(after.texts[0]).toMatchObject({ align: 'center', bold: true, italic: false });
  expect(errors).toEqual([]);
});

test('a wire segment is dragged across its axis; the T-junction rides the bus (ADR-019)', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await loadDraft(page, busBranchDoc());
  // The vertical segment of `loop` (x = 150 mm) goes left by 30 mm, with a wobble along it.
  await dragTo(page, { x: 15000, y: 6000 }, { x: 12000, y: 6700 });
  let d = await getDoc(page);
  expect(checkInvariants(d)).toEqual([]);
  expect(d.wires.find((w) => w.id === 'loop')!.bends).toEqual([{ x: 12000, y: 3000 }]);
  expect(d.nodes.find((n) => n.id === 'n1')!.at).toEqual({ x: 12000, y: 10000 });
  expect(sameNet(d, 'loop', 'left', 'right')).toBe(true);
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().selection)).toEqual([
    { kind: 'wire', id: 'loop' },
  ]);
  // And back: one undo step per drag.
  await dragTo(page, { x: 12000, y: 6000 }, { x: 15000, y: 6000 });
  d = await getDoc(page);
  expect(d.nodes.find((n) => n.id === 'n1')!.at).toEqual({ x: 15000, y: 10000 });
  await page.keyboard.press('ControlOrMeta+KeyZ');
  d = await getDoc(page);
  expect(d.nodes.find((n) => n.id === 'n1')!.at).toEqual({ x: 12000, y: 10000 });
  expect(errors).toEqual([]);
});

test('the free end of a wire is dragged back: the wire gets shorter (ADR-020)', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await loadDraft(page, busBranchDoc());
  // `right` runs from the node at x = 150 mm to a free end at x = 200 mm.
  await dragTo(page, { x: 20000, y: 10000 }, { x: 17000, y: 10000 });
  const d = await getDoc(page);
  expect(checkInvariants(d)).toEqual([]);
  expect(d.wires).toHaveLength(busBranchDoc().wires.length);
  expect(d.wires.find((w) => w.id === 'right')!.b).toEqual({
    kind: 'free',
    at: { x: 17000, y: 10000 },
  });
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().wire)).toBeNull();
  await page.keyboard.press('ControlOrMeta+KeyZ');
  expect((await getDoc(page)).wires.find((w) => w.id === 'right')!.b).toEqual({
    kind: 'free',
    at: { x: 20000, y: 10000 },
  });
  // A click without a move starts a new wire from the end, as before.
  await clickAt(page, { x: 20000, y: 10000 });
  expect(await page.evaluate(() => window.ecdeDebug!.store.getState().wire?.points)).toEqual([
    { x: 20000, y: 10000 },
  ]);
  expect(errors).toEqual([]);
});

test('the free end of a wire released on another wire makes a T-branch with a dot (ADR-020)', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  const hook = {
    id: 'hook',
    // Free at the top: a wire from the lamp pin would run over `loop` and merge into it (ADR-029).
    a: { kind: 'free' as const, at: { x: 8000, y: 1000 } },
    b: { kind: 'free' as const, at: { x: 8000, y: 6000 } },
    bends: [],
  };
  await loadDraft(page, busBranchDoc([hook]));
  // Down onto the bus `left` at y = 100 mm.
  await dragTo(page, { x: 8000, y: 6000 }, { x: 8000, y: 10000 });
  const d = await getDoc(page);
  expect(checkInvariants(d)).toEqual([]);
  const end = d.wires.find((w) => w.id === 'hook')!.b;
  expect(end.kind).toBe('node');
  expect(sameNet(d, 'hook', 'left', 'right')).toBe(true);
  // The new node has three wires: the dot is drawn.
  expect(d.nodes.some((n) => n.at.x === 8000 && n.at.y === 10000)).toBe(true);
  expect(errors).toEqual([]);
});

test('labels are dragged by the mouse and stay upright after a turn', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await loadDraft(page, circuitDoc());
  const box = () =>
    page.evaluate(() => {
      const s = window.ecdeDebug!.store;
      return s.layout(s.getState().doc)!.labels.find((l) => l.part === 'hl1')!.box;
    });
  const b = await box();
  const grab = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
  await dragTo(page, grab, { x: grab.x + 500, y: grab.y - 300 });
  let d = await getDoc(page);
  expect(d.parts.find((p) => p.id === 'hl1')).toMatchObject({
    x: 15000,
    y: 7500,
    labels: { designator: { x: 500, y: -300 } },
  });
  const moved = await box();
  expect(moved.x0 - b.x0).toBeCloseTo(500, 3);
  await page.keyboard.press('KeyR');
  d = await getDoc(page);
  expect(d.parts.find((p) => p.id === 'hl1')!.rotation).toBe(90);
  // Still one upright line of text: its box is wider than tall.
  const turned = await box();
  expect(turned.x1 - turned.x0).toBeGreaterThan(turned.y1 - turned.y0);
  expect(errors).toEqual([]);
});

test('warnings: overflowing text and a part over the margin are marked; export asks first', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await open(page);
  await loadDraft(page, circuitDoc());
  await expect(page.getByTestId('off-margin')).toHaveCount(0);

  await dragTo(page, { x: 15000, y: 7500 }, { x: 19500, y: 7500 });
  await expect(page.getByTestId('off-margin')).not.toHaveCount(0);
  await page.getByTestId('tool-text').click();
  await clickAt(page, { x: 2000, y: 12000 });
  await page
    .getByTestId('text-input')
    .fill('Очень длинный вопрос, который не помещается в маленький блок. '.repeat(4));
  await page.getByTestId('text-input').blur();
  await expect(page.getByTestId('text-overflow')).toHaveCount(1);
  await expect(page.getByTestId('overflow-message')).toHaveText(ui.editor.textOverflow);
  await page.getByTestId('canvas').screenshot({ path: `${OUT}/warnings-${browserName}.png` });

  await openExportMenu(page);
  await page.getByTestId('export-single').click();
  const dialog = page.getByTestId('export-warnings');
  await expect(dialog).toContainText(ui.editor.warnOverflow(1));
  await expect(dialog).toContainText('За полями');
  await dialog.screenshot({ path: `${OUT}/export-warning-${browserName}.png` });
  await page.getByTestId('export-cancel').click();
  await expect(dialog).toHaveCount(0);
  // "Экспортировать" still makes the PDF.
  await openExportMenu(page);
  await page.getByTestId('export-single').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-anyway').click(),
  ]);
  expect(
    readFileSync(await download.path())
      .subarray(0, 5)
      .toString(),
  ).toBe('%PDF-');

  // Off the sheet is a stronger warning.
  await page.keyboard.press('Escape');
  await dragTo(page, { x: 19500, y: 7500 }, { x: 20750, y: 7500 });
  await expect(page.getByTestId('off-page')).not.toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a stage 1 draft (schema 1) opens after the update, with its circuit intact', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await open(page);
  const v2 = circuitDoc();
  const used = new Set(v2.parts.map((p) => p.symbol));
  const v1 = {
    schema: 1,
    title: v2.title,
    lang: v2.lang,
    page: v2.page,
    style: v2.style,
    symbols: Object.fromEntries(Object.entries(v2.symbols).filter(([k]) => used.has(k))),
    parts: v2.parts.map((p) => ({ ...p, labels: undefined })),
    wires: v2.wires,
    nodes: v2.nodes,
  };
  await loadDraft(page, v1);
  const d = await getDoc(page);
  expect(d.schema).toBe(DOC_SCHEMA_VERSION);
  expect(d.parts.map((p) => p.designator)).toEqual(['GB1', 'SA1', 'HL1', null]);
  expect(netsOf(d)).toEqual(netsOf(v2));
  expect(errors).toEqual([]);
});

test('the preview downloads the sheet it shows; warnings come over it, Esc goes back to it', async ({
  page,
  browserName,
}) => {
  const errors = watchErrors(page);
  await openWith(page, stage2Doc());
  await page.getByTestId('preview').click();
  const button = page.getByTestId('preview-download');
  await page.screenshot({ path: `${OUT}/preview-download-${browserName}.png` });
  const sheet = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    const [pdf] = await inspectPdf(new Uint8Array(readFileSync(await file.path())));
    return {
      name: file.suggestedFilename().normalize('NFC'),
      size: [Math.round(pdf!.widthMm), Math.round(pdf!.heightMm)],
      texts: pdf!.texts.map((t) => t.str),
      dashed: pdf!.paths.filter((p) => p.dashed).length,
    };
  };
  const { title } = stage2Doc();
  const { studentFile, twoUpFile, controlSheet } = ui.editor;
  const single = await sheet();
  expect(single).toMatchObject({ name: `${title}.pdf`, size: [210, 148] });
  expect(single.texts).toContain('220');
  await page.getByTestId('preview-student').check();
  const pupil = await sheet();
  expect(pupil.name).toBe(`${title} — ${studentFile}.pdf`);
  expect(pupil.texts).not.toContain('220');
  await page.getByTestId('preview-two-up').check();
  const twoUp = { name: `${title} — ${studentFile} — ${twoUpFile}.pdf`, size: [210, 297] };
  expect(await sheet()).toMatchObject({ ...twoUp, dashed: 1 });
  await page.getByTestId('preview-cut-mark').uncheck();
  expect(await sheet()).toMatchObject({ ...twoUp, dashed: 0 });
  await page.getByTestId('preview-control').check();
  expect(await sheet()).toMatchObject({ name: `${controlSheet}.pdf`, size: [210, 297] });
  // The window stays for the next download.
  await expect(page.getByTestId('preview-svg')).toBeVisible();
  await page.getByTestId('preview-close').click();

  // A part over the margin: the same question as from the menu.
  await place(page, 'lamp', { x: 500, y: 13500 });
  await page.getByTestId('preview').click();
  await button.click();
  const warnings = page.getByTestId('export-warnings');
  await expect(warnings).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(warnings).toHaveCount(0);
  await expect(page.getByTestId('preview-svg')).toBeVisible();
  await button.click();
  await Promise.all([page.waitForEvent('download'), warnings.getByTestId('export-anyway').click()]);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('preview-svg')).toHaveCount(0);
  expect(errors).toEqual([]);
});

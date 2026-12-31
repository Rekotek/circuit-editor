import { expect, type Page, type Locator } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { SECTIONS } from '../src/catalog/index.ts';
import type { Doc } from '../src/model/document.ts';
import type { DocMeta } from '../src/storage/contract.ts';
import { pinPosition } from '../src/model/geometry.ts';
import type { Point } from '../src/units/index.ts';
import '../src/ui/editor/debug-hook.ts';

/** Helpers shared by the editor specs. Sheet points are in hundredths of a mm. */

/** Every console error fails the test: in dev the store checks the model invariants after each command. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/** The editor is ready once the sheet is fitted into the canvas: before that client points are off. */
export async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.ecdeDebug?.ready() === true);
}

/** A new schematic, made with the button of «Мои схемы», open in the editor. */
export async function open(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByTestId('doc-create').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await ready(page);
}

let seq = 0;
/** An id no other test of the run uses (the files of one browser share its database). */
export const uniqueId = (prefix = 'e2e'): string =>
  `${prefix}-${Date.now().toString(36)}-${process.pid}-${++seq}`;

/** Put a document on the server as it is. Returns its id. */
export async function createOnServer(
  page: Page,
  doc: unknown,
  opts: { id?: string; themeId?: string | null } = {},
): Promise<string> {
  const id = opts.id ?? uniqueId();
  const res = await page.request.put(`/api/documents/${id}`, {
    headers: { 'If-None-Match': '*' },
    data: { body: doc, themeId: opts.themeId ?? null },
  });
  expect(res.status(), await res.text()).toBe(201);
  return id;
}

/** Open the editor on a document that is already on the server. */
export async function openDoc(page: Page, id: string): Promise<void> {
  await page.goto(`/d/${id}`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await ready(page);
}

/** Put a document on the server and open it in the editor. */
export async function openWith(page: Page, doc: unknown): Promise<string> {
  const id = await createOnServer(page, doc);
  await openDoc(page, id);
  return id;
}

/** Unfold «Оформление» of the sheet's properties: line width, part size, font sizes. */
export async function openSheetStyle(page: Page): Promise<void> {
  const fold = page.getByTestId('sheet-style');
  if ((await fold.getAttribute('aria-expanded')) === 'false') await fold.click();
}

export const docId = (page: Page): Promise<string> =>
  page.evaluate(() => window.ecdeDebug!.docId());

/** The document as the server has it. */
export async function serverDoc(page: Page, id: string): Promise<{ meta: DocMeta; body: Doc }> {
  const res = await page.request.get(`/api/documents/${id}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as { meta: DocMeta; body: Doc };
}

/** Replace the cached copy of the open document (IndexedDB) with `record`. */
export async function putCacheRecord(page: Page, record: unknown): Promise<void> {
  await page.evaluate(
    (r) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('ecde-author', 2);
        req.onsuccess = () => {
          const tx = req.result.transaction('docs', 'readwrite');
          tx.objectStore('docs').put(r);
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    record,
  );
}

export const getDoc = (page: Page): Promise<Doc> =>
  page.evaluate(() => JSON.parse(JSON.stringify(window.ecdeDebug!.store.getState().doc)) as Doc);

export const client = (page: Page, p: Point): Promise<Point> =>
  page.evaluate((q) => window.ecdeDebug!.toClient(q), p);

export async function clickAt(
  page: Page,
  p: Point,
  opts: { button?: 'left' | 'right' } = {},
): Promise<void> {
  const c = await client(page, p);
  await page.mouse.click(c.x, c.y, opts);
}

export async function dragTo(page: Page, from: Point, to: Point): Promise<void> {
  const a = await client(page, from);
  const b = await client(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

export async function pin(page: Page, designatorOrId: string, pinId: string): Promise<Point> {
  const d = await getDoc(page);
  const part = d.parts.find((p) => p.designator === designatorOrId || p.id === designatorOrId)!;
  return pinPosition(d, part, pinId);
}

/** Picks a part in the palette, unfolding its section first if it is folded (ADR-030). */
export async function pickPart(page: Page, symbol: string): Promise<void> {
  const section = SECTIONS.find((s) => s.entries.some((d) => d.id === symbol));
  if (!section) throw new Error(`no catalog section has ${symbol}`);
  const header = page.getByTestId(`catalog-section-${section.id}`);
  if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click();
  await page.getByTestId(`catalog-${symbol}`).click();
}

export async function place(page: Page, symbol: string, at: Point): Promise<void> {
  await pickPart(page, symbol);
  await clickAt(page, at);
  await page.keyboard.press('Escape');
}

/** The PDF items live in the «Скачать PDF» menu: open it unless it is open already. */
export async function openExportMenu(page: Page): Promise<void> {
  if (await page.getByTestId('export-single').isVisible()) return;
  await page.getByTestId('export-menu').click();
}

export async function exportBytes(page: Page, testId: string): Promise<Uint8Array> {
  if (testId.startsWith('export-')) await openExportMenu(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId(testId).click(),
  ]);
  return new Uint8Array(readFileSync(await download.path()));
}

/**
 * Tab and Shift+Tab never put the focus on something outside the window. The focus may leave
 * the page (the browser's own buttons): the body has it then.
 */
export async function expectFocusKept(page: Page, window: Locator): Promise<void> {
  // Safari's Tab skips buttons; with Option it goes over all of them.
  const alt = page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+' : '';
  let inside = 0;
  for (const key of [...Array<string>(12).fill('Tab'), ...Array<string>(12).fill('Shift+Tab')]) {
    await page.keyboard.press(`${alt}${key}`);
    const at = await window.evaluate((el) => {
      const now = document.activeElement;
      if (now === null || now === document.body) return 'page';
      return el.contains(now) ? 'window' : now.outerHTML.slice(0, 120);
    });
    expect(['page', 'window']).toContain(at);
    if (at === 'window') inside++;
  }
  // Not a page where Tab does nothing at all.
  expect(inside).toBeGreaterThan(5);
}

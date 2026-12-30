import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { Doc } from '../src/model/document.ts';
import { stage2Doc } from '../src/test-support/fixtures.ts';
import '../src/ui/editor/debug-hook.ts';
import { ui } from '../src/ui/strings.ts';
import { createOnServer, openDoc, openWith, serverDoc, uniqueId, watchErrors } from './helpers.ts';

/** ADR-049: a failure while drawing shows a screen with a way out, not an empty page. */

const screen = (page: Page) => page.getByTestId('crash');

/** The next render of the editor throws; the committed document stays as it is. */
const breakEditor = (page: Page) =>
  page.evaluate(() => {
    const store = window.ecdeDebug!.store as unknown as {
      set: (patch: Record<string, unknown>) => void;
    };
    store.set({ doc: null });
  });

/** Pages that measure their sheet fail as soon as they are shown. */
const breakFirstRender = (page: Page) =>
  page.addInitScript(() => {
    window.ResizeObserver = function () {
      throw new Error('broken on purpose');
    } as unknown as typeof ResizeObserver;
  });

async function savedFile(page: Page): Promise<{ id: string; document: Doc }> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('crash-file').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.ecde\.json$/);
  return JSON.parse(readFileSync(await download.path(), 'utf8')) as { id: string; document: Doc };
}

test('a crash after a change: the file and the reopened schematic have the change', async ({
  page,
  browserName,
}) => {
  const id = await openWith(page, stage2Doc());
  const title = `Сбой ${uniqueId()}`;
  await page.getByTestId('title-input').fill(title);
  await page.getByTestId('title-input').press('Enter');
  await breakEditor(page);
  await expect(screen(page)).toBeVisible();
  await page.screenshot({ path: `test-results/crash-${browserName}.png` });
  const file = await savedFile(page);
  expect(file.id).toBe(id);
  expect(file.document.title).toBe(title);

  await page.getByTestId('crash-reload').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(page.getByTestId('doc-title')).toHaveText(title);
  await expect(page.getByTestId('conflict-notice')).toHaveCount(0);
  await expect.poll(async () => (await serverDoc(page, id)).body.title).toBe(title);
  expect(page.url()).toContain(`/d/${id}`);
});

test('a conflict found after the crash: the file has the change, the list tells about the copy', async ({
  page,
}) => {
  const id = await openWith(page, stage2Doc());
  await saveElsewhere(page, id);
  const title = `Моя правка ${uniqueId()}`;
  await page.getByTestId('title-input').fill(title);
  // The copy reaches the server: the conflict has been settled behind the screen.
  const settled = page.waitForResponse((r) => r.request().method() === 'PUT' && r.status() === 201);
  await page.getByTestId('title-input').press('Enter');
  await breakEditor(page);
  await expect(screen(page)).toBeVisible();
  await settled;
  expect((await savedFile(page)).document.title).toBe(title);

  await page.getByTestId('crash-reload').click();
  await expect(page.getByTestId('library-away')).toContainText(title);
});

/** Another computer saves the same schematic; this tab does not know yet. */
async function saveElsewhere(page: Page, id: string): Promise<void> {
  const res = await page.request.put(`/api/documents/${id}`, {
    headers: { 'If-Match': '1' },
    data: { body: { ...stage2Doc(), title: 'С другого компьютера' } },
  });
  expect(res.status()).toBe(200);
}

test('a crash after a conflict that was shown: "open again" opens the copy, not the original', async ({
  page,
}) => {
  const id = await openWith(page, stage2Doc());
  await saveElsewhere(page, id);
  const title = `Копия ${uniqueId()}`;
  await page.getByTestId('title-input').fill(title);
  await page.getByTestId('title-input').press('Enter');
  await page.getByTestId('conflict-dismiss').click();
  const address = page.url();
  expect(address).not.toContain(id);
  await breakEditor(page);
  await page.getByTestId('crash-reload').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(page.getByTestId('doc-title')).toContainText(title);
  expect(page.url()).toBe(address);
});

test('"open again" waits for a conflict that is still being settled', async ({ page }) => {
  const id = await openWith(page, stage2Doc());
  await saveElsewhere(page, id);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let copySent = false;
  await page.route('**/api/documents/*', async (route) => {
    if (route.request().method() === 'PUT' && !route.request().url().endsWith(id)) {
      copySent = true;
      await held;
    }
    await route.continue();
  });
  const title = `Медленная сеть ${uniqueId()}`;
  await page.getByTestId('title-input').fill(title);
  await page.getByTestId('title-input').press('Enter');
  await breakEditor(page);
  await expect.poll(() => copySent).toBe(true);
  await page.getByTestId('crash-reload').click();
  await expect(page.getByTestId('crash-reload')).toBeDisabled();
  await expect(page.getByTestId('crash-waiting')).toHaveText(ui.crash.waiting);
  release();
  await expect(page.getByTestId('library-away')).toContainText(title);
});

test('left and opened again while the copy of a conflict is being sent: the copy keeps the change', async ({
  page,
}) => {
  const id = await openWith(page, stage2Doc());
  await saveElsewhere(page, id);
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let copyId = '';
  await page.route('**/api/documents/*', async (route) => {
    const sentTo = route.request().url().split('/').pop()!;
    if (route.request().method() === 'PUT' && sentTo !== id && copyId === '') {
      copyId = sentTo;
      await held;
    }
    await route.continue();
  });
  const mine = `Моя правка ${uniqueId()}`;
  await page.getByTestId('title-input').fill(mine);
  await page.getByTestId('title-input').press('Enter');
  await page.getByTestId('to-library').click();
  await expect.poll(() => copyId).not.toBe('');
  await page.goBack();
  await expect(page.getByTestId('doc-title')).toHaveText('С другого компьютера');
  release();
  await expect
    .poll(async () => (await page.request.get(`/api/documents/${copyId}`)).status())
    .toBe(200);
  const next = `Поверх чужой ${uniqueId()}`;
  await page.getByTestId('title-input').fill(next);
  await page.getByTestId('title-input').press('Enter');
  await expect.poll(async () => (await serverDoc(page, id)).body.title).toBe(next);
  await expect(page.getByTestId('conflict-notice')).toHaveCount(0);
  expect((await serverDoc(page, copyId)).body.title).toContain(mine);
  await page.getByTestId('to-library').click();
  await expect(page.getByTestId('library-away')).toContainText(mine);
});

test('a change the server refuses after the crash: "open again" leads to the list, which tells', async ({
  page,
}) => {
  const id = await openWith(page, stage2Doc());
  await page.route(`**/api/documents/${id}`, (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({ status: 413, json: { error: 'too-large' } })
      : route.continue(),
  );
  const title = `Отказ ${uniqueId()}`;
  await page.getByTestId('title-input').fill(title);
  await page.getByTestId('title-input').press('Enter');
  await breakEditor(page);
  await page.getByTestId('crash-reload').click();
  await expect(page.getByTestId('library-away')).toContainText(ui.library.refusedWhileAway);
  // The change is still on this computer, and goes out once the server takes it.
  await page.unroute(`**/api/documents/${id}`);
  await openDoc(page, id);
  await expect(page.getByTestId('doc-title')).toHaveText(title);
  await expect.poll(async () => (await serverDoc(page, id)).body.title).toBe(title);
});

test('a conflict found while the preview is open: its window is on top', async ({ page }) => {
  const id = await openWith(page, stage2Doc());
  await saveElsewhere(page, id);
  await page.getByTestId('title-input').fill(`Моя правка ${uniqueId()}`);
  await page.getByTestId('title-input').press('Enter');
  await page.getByTestId('preview').click();
  // A click reaches the button only when nothing lies over it.
  await page.getByTestId('conflict-dismiss').click();
  await expect(page.getByTestId('conflict-notice')).toHaveCount(0);
  const preview = page.getByRole('dialog', { name: ui.editor.previewTitle });
  await expect(preview).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
});

test('a crash while opening: the file has the schematic, the list is one click away', async ({
  page,
}) => {
  const doc = stage2Doc();
  const id = await createOnServer(page, doc);
  await breakFirstRender(page);
  await page.goto(`/d/${id}`);
  await expect(screen(page)).toBeVisible();
  expect((await savedFile(page)).document).toEqual(doc);
  await page.getByTestId('crash-home').click();
  await expect(page.getByTestId('library')).toBeVisible();
});

test('a crash outside the editor: no file button, and "back" leaves the screen', async ({
  page,
}) => {
  await breakFirstRender(page);
  // Somebody else's schematic, as the server would answer: the viewer measures its sheet.
  await page.route('**/api/documents/foreign', async (route) => {
    const id = await createOnServer(page, stage2Doc());
    const own = await serverDoc(page, id);
    await route.fulfill({
      json: { ...own, owner: { id: 'someone', displayName: 'Другой' } },
    });
  });
  await page.goto('/shared');
  await expect(page.getByTestId('shared')).toBeVisible();
  await page.evaluate(() => {
    window.history.pushState(null, '', '/v/foreign');
    window.dispatchEvent(new Event('ecde:navigate'));
  });
  await expect(screen(page)).toBeVisible();
  await expect(page.getByTestId('crash-file')).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId('shared')).toBeVisible();
  await expect(screen(page)).toHaveCount(0);
});

const HUGE = Number.MAX_SAFE_INTEGER;
const extremes: Record<string, (d: Doc) => Doc> = {
  'font size': (d) => ({ ...d, text: { labelSize: HUGE, textSize: HUGE } }),
  'part positions': (d) => ({
    ...d,
    wires: [],
    nodes: [],
    parts: d.parts.map((p) => ({ ...p, x: HUGE, y: -HUGE })),
  }),
  'margin and line width': (d) => ({
    ...d,
    page: { ...d.page, margin: HUGE },
    style: { ...d.style, base: HUGE },
  }),
  'long text': (d) => ({
    ...d,
    texts: d.texts.map((t) => ({ ...t, text: 'слово '.repeat(5000) })),
  }),
};
for (const [name, change] of Object.entries(extremes)) {
  test(`extreme values open in the editor: ${name}`, async ({ page }) => {
    const errors = watchErrors(page);
    const id = await createOnServer(page, change(stage2Doc()));
    await openDoc(page, id);
    await expect(screen(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('a browser without IndexedDB, no connection: "open again" keeps the unsent change', async ({
  page,
}) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('refused on purpose', 'InvalidStateError');
    };
  });
  await openWith(page, stage2Doc());
  await page.route('**/api/**', (r) => r.abort('internetdisconnected'));
  const title = `В памяти ${uniqueId()}`;
  await page.getByTestId('title-input').fill(title);
  await page.getByTestId('title-input').press('Enter');
  await breakEditor(page);
  await page.getByTestId('crash-reload').click();
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(page.getByTestId('doc-title')).toHaveText(title);
});

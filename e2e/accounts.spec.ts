import { expect, test, type Browser, type Page } from '@playwright/test';
import { LOCAL_AUTHOR_PASSWORD } from '../scripts/password-sql.ts';
import { ui } from '../src/ui/strings.ts';
import { circuitDoc } from '../src/test-support/fixtures.ts';
import { createOnServer, uniqueId, watchErrors } from './helpers.ts';

/** Accounts, workspaces and read-only sharing (ADR-042, docs/DECISIONS.md). */

const A = ui.auth;

/** A new student made by the author (this page is signed in as the author). */
async function addStudent(page: Page, name: string): Promise<{ login: string; password: string }> {
  const login = uniqueId('s')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 32);
  const password = `Pass-${login}-7`;
  const res = await page.request.post('/api/users', {
    data: { login, displayName: name, password },
  });
  expect(res.status(), await res.text()).toBe(201);
  return { login, password };
}

/** A browser of its own, nobody signed in: another computer. */
async function stranger(browser: Browser, baseURL: string | undefined): Promise<Page> {
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    viewport: { width: 1400, height: 1000 },
  });
  return context.newPage();
}

async function signIn(page: Page, login: string, password: string): Promise<void> {
  await page.goto('/');
  await page.getByTestId('login-name').fill(login);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('library')).toBeVisible();
}

test('without a session the login form is shown; a wrong password is refused', async ({
  browser,
  baseURL,
}) => {
  const page = await stranger(browser, baseURL);
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByTestId('login')).toBeVisible();
  await page.getByTestId('login-name').fill('author');
  await page.getByTestId('login-password').fill('wrong-password');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-error')).toHaveText(A.badLogin);
  await page.getByTestId('login-password').fill(LOCAL_AUTHOR_PASSWORD);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('library')).toBeVisible();
  await expect(page.getByTestId('user-menu')).toContainText('Автор');
  // The address typed before signing in is kept.
  await page.context().clearCookies();
  await page.goto('/shared');
  await expect(page.getByTestId('login')).toBeVisible();
  await page.getByTestId('login-name').fill('author');
  await page.getByTestId('login-password').fill(LOCAL_AUTHOR_PASSWORD);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('shared')).toBeVisible();
  expect(errors.filter((e) => !e.includes('401'))).toEqual([]);
  await page.context().close();
});

test('«Чужой компьютер»: the session ends with the browser; the choice stays on this computer', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await addStudent(page, 'Зоя');
  const zoya = await stranger(browser, baseURL);
  const sessionCookie = async () =>
    (await zoya.context().cookies()).find((c) => c.name === 'ecde_session');

  // Off by default: an ordinary session, the cookie has a lifetime.
  await zoya.goto('/');
  await expect(zoya.getByTestId('login-shared')).not.toBeChecked();
  await signIn(zoya, student.login, student.password);
  expect((await sessionCookie())?.expires).toBeGreaterThan(Date.now() / 1000);
  await zoya.getByTestId('user-menu').click();
  await zoya.getByTestId('sign-out').click();
  await expect(zoya.getByTestId('login')).toBeVisible();

  // Switched on: a cookie without a lifetime, which the browser drops when it is closed.
  await zoya.getByText(A.sharedComputer).click();
  await expect(zoya.getByTestId('login-shared')).toBeChecked();
  await signIn(zoya, student.login, student.password);
  expect((await sessionCookie())?.expires).toBe(-1);

  // Nobody is kept for work without a connection, also after the page is loaded again.
  const kept = () => zoya.evaluate(() => localStorage.getItem('ecde:user'));
  expect(await kept()).toBeNull();
  await zoya.reload();
  await expect(zoya.getByTestId('library')).toBeVisible();
  expect(await kept()).toBeNull();

  // The choice belongs to the computer: it is still on for the next person, after a sign-out.
  await zoya.getByTestId('user-menu').click();
  await zoya.getByTestId('sign-out').click();
  await expect(zoya.getByTestId('login')).toBeVisible();
  await expect(zoya.getByTestId('login-shared')).toBeChecked();
  await zoya.reload();
  await expect(zoya.getByTestId('login-shared')).toBeChecked();
  await zoya.context().close();
});

test('«Чужой компьютер»: after the browser is closed nobody works without a connection', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await addStudent(page, 'Яша');
  const yasha = await stranger(browser, baseURL);
  // An ordinary login first: this computer keeps the user for work without a connection.
  await signIn(yasha, student.login, student.password);
  expect(await yasha.evaluate(() => localStorage.getItem('ecde:user'))).not.toBeNull();
  await yasha.getByTestId('doc-create').click();
  await expect(yasha.getByTestId('canvas')).toBeVisible();
  await yasha.getByTestId('to-library').click();
  await expect(yasha.getByTestId('doc-row')).toHaveCount(1);
  // The cookie is gone (as after 30 days); the same person signs in with the choice on.
  await yasha.context().clearCookies();
  await yasha.goto('/');
  await yasha.getByText(A.sharedComputer).click();
  await signIn(yasha, student.login, student.password);
  await expect(yasha.getByTestId('doc-row')).toHaveCount(1);
  // The browser is closed (the cookie goes), then the page is opened without a connection.
  await yasha.context().clearCookies();
  await yasha.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await yasha.goto('/');
  await expect(yasha.getByTestId('login')).toBeVisible();
  await expect(yasha.getByTestId('login-notice')).toHaveText(A.offline);
  await expect(yasha.getByTestId('library')).toHaveCount(0);
  await yasha.context().close();
});

test('a new student starts from the empty list: examples to look at, a schematic to create', async ({
  page,
  browser,
  baseURL,
  browserName,
}) => {
  const student = await addStudent(page, `Новичок ${uniqueId('mark')}`);
  const novice = await stranger(browser, baseURL);
  await signIn(novice, student.login, student.password);
  const start = novice.getByTestId('library-empty');
  await expect(start).toContainText(ui.library.empty);
  await novice.screenshot({ path: `test-results/first-screen-${browserName}.png` });

  await start.getByTestId('empty-examples').click();
  await expect(novice.getByTestId('shared')).toBeVisible();
  await expect(novice.locator('[data-doc-id="example-ne555-flasher"]')).toBeVisible();
  await novice.getByTestId('to-library').click();

  await start.getByTestId('empty-create').click();
  await expect(novice.getByTestId('canvas')).toBeVisible();
  await novice.getByTestId('to-library').click();
  await expect(novice.getByTestId('doc-row')).toHaveCount(1);
  await expect(start).toHaveCount(0);
  // Nothing matches the search: the list is not empty, so no panel.
  await novice.getByTestId('library-search').fill('нет такой схемы');
  await expect(start).toHaveText(ui.library.nothingFound);
  await novice.context().close();
});

test('the empty list without a connection offers no examples', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await addStudent(page, `Новичок ${uniqueId('mark')}`);
  const novice = await stranger(browser, baseURL);
  await signIn(novice, student.login, student.password);
  await expect(novice.getByTestId('empty-examples')).toBeVisible();
  await novice.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await novice.reload();
  await expect(novice.getByTestId('library-offline')).toBeVisible();
  await expect(novice.getByTestId('empty-create')).toBeVisible();
  await expect(novice.getByTestId('empty-examples')).toHaveCount(0);
  await novice.context().close();
});

test('a student works in a workspace of their own and copies an open schematic of the author', async ({
  page,
  browser,
  baseURL,
}) => {
  const m = uniqueId('mark');
  const secret = await createOnServer(page, { ...circuitDoc(), title: `Тайна ${m}` });
  const open = await createOnServer(page, { ...circuitDoc(), title: `Открытая ${m}` });
  // The author opens one schematic for everybody from the row menu.
  await page.goto(`/?q=${encodeURIComponent(m)}`);
  const row = page.locator(`[data-doc-id="${open}"]`);
  await row.getByTestId('doc-menu').click();
  await page.getByTestId('doc-share').click();
  await expect(page.getByTestId('library-notice')).toHaveText(
    ui.shared.sharedNotice(`Открытая ${m}`),
  );
  await expect(row.getByTestId('doc-shared')).toBeVisible();

  const student = await addStudent(page, `Петя ${m}`);
  const petya = await stranger(browser, baseURL);
  await signIn(petya, student.login, student.password);
  // Own list: empty, starter themes.
  await expect(petya.getByTestId('library-empty')).toBeVisible();
  // «Схемы других»: the open one only.
  await petya.getByTestId('to-shared').click();
  await expect(petya.locator(`[data-doc-id="${open}"]`)).toBeVisible();
  await expect(petya.locator(`[data-doc-id="${secret}"]`)).toHaveCount(0);
  // The private one by its address: nothing.
  await petya.goto(`/d/${secret}`);
  await expect(petya.getByTestId('editor-unavailable')).toContainText(ui.editor.notFound);
  // The open one in the editor's address goes to the viewer: read only, no editor.
  await petya.goto(`/d/${open}`);
  await expect(petya.getByTestId('viewer')).toBeVisible();
  await expect(petya).toHaveURL(new RegExp(`/v/${open}$`));
  await expect(petya.getByTestId('viewer-owner')).toHaveText(ui.viewer.owner('Автор'));
  await expect(petya.getByTestId('viewer-svg')).toBeVisible();
  await expect(petya.getByTestId('canvas')).toHaveCount(0);
  // Copy to own schematics: the editor opens on the copy, which saves.
  await petya.getByTestId('viewer-copy').click();
  await expect(petya.getByTestId('canvas')).toBeVisible();
  await expect(petya.getByTestId('doc-title')).toHaveText(ui.library.copyOf(`Открытая ${m}`));
  await petya.getByTestId('to-library').click();
  await expect(petya.getByTestId('doc-row')).toHaveCount(1);
  // The author's original is untouched.
  const original = await page.request.get(`/api/documents/${open}`);
  expect(((await original.json()) as { meta: { revision: number } }).meta.revision).toBe(1);
  await petya.context().close();
});

test('the admin sees every student schematic in «Схемы других», closed ones marked', async ({
  page,
  browser,
  baseURL,
}) => {
  const m = uniqueId('mark');
  const student = await addStudent(page, `Маша ${m}`);
  const masha = await stranger(browser, baseURL);
  await signIn(masha, student.login, student.password);
  const id = await createOnServer(masha, { ...circuitDoc(), title: `Машина ${m}` });
  await masha.context().close();
  await page.goto('/shared');
  const row = page.locator(`[data-doc-id="${id}"]`);
  await expect(row).toContainText(`Маша ${m}`);
  await expect(row.getByTestId('shared-closed')).toBeVisible();
  await row.getByRole('link').click();
  await expect(page.getByTestId('viewer')).toBeVisible();
  await expect(page.getByTestId('viewer-copy')).toBeEnabled();
});

test('the admin closes a student’s open schematic; a blocked student’s schematics are hidden (ADR-047)', async ({
  page,
  browser,
  baseURL,
}) => {
  const errors = watchErrors(page);
  const m = uniqueId('mark');
  const owner = await addStudent(page, `Маша ${m}`);
  const reader = await addStudent(page, `Петя ${m}`);
  const masha = await stranger(browser, baseURL);
  await signIn(masha, owner.login, owner.password);
  const id = await createOnServer(masha, { ...circuitDoc(), title: `Машина ${m}` });
  const share = async () => {
    const res = await masha.request.patch(`/api/documents/${id}`, {
      data: { visibility: 'shared' },
    });
    expect(res.status(), await res.text()).toBe(200);
  };
  await share();
  const petya = await stranger(browser, baseURL);
  await signIn(petya, reader.login, reader.password);
  await petya.goto('/shared');
  const seen = petya.locator(`[data-doc-id="${id}"]`);
  await expect(seen).toBeVisible();
  // A student has no such action.
  await expect(petya.getByTestId('shared-close')).toHaveCount(0);

  // The admin: the action is on an open schematic only, and asks first.
  await page.goto('/shared');
  const row = page.locator(`[data-doc-id="${id}"]`);
  await expect(row.getByTestId('shared-closed')).toHaveCount(0);
  await row.getByTestId('shared-close').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText(
    ui.shared.closeText(`Машина ${m}`, `Маша ${m}`),
  );
  await page.getByTestId('confirm-cancel').click();
  await expect(row.getByTestId('shared-close')).toBeVisible();
  await row.getByTestId('shared-close').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('shared-notice')).toHaveText(ui.shared.closedNotice(`Машина ${m}`));
  // It stays in the admin's list as a closed one; other students no longer see it.
  await expect(row.getByTestId('shared-closed')).toBeVisible();
  await expect(row.getByTestId('shared-close')).toHaveCount(0);
  await page.reload();
  await expect(row.getByTestId('shared-closed')).toBeVisible();
  await petya.reload();
  await expect(petya.getByTestId('shared')).toBeVisible();
  await expect(seen).toHaveCount(0);

  // The owner opens it again; then the admin blocks the owner: hidden again, and by address.
  await share();
  await petya.reload();
  await expect(seen).toBeVisible();
  const users = (await (await page.request.get('/api/users')).json()) as {
    users: { id: string; login: string }[];
  };
  const mashaId = users.users.find((u) => u.login === owner.login)?.id ?? '';
  const block = await page.request.patch(`/api/users/${mashaId}`, { data: { disabled: true } });
  expect(block.status(), await block.text()).toBe(200);
  await petya.reload();
  await expect(petya.getByTestId('shared')).toBeVisible();
  await expect(seen).toHaveCount(0);
  await petya.goto(`/v/${id}`);
  await expect(petya.getByTestId('viewer-unavailable')).toContainText(ui.viewer.notFound);
  // The admin still sees it.
  await page.reload();
  await expect(row).toBeVisible();
  await masha.context().close();
  await petya.context().close();
  expect(errors).toEqual([]);
});

test('limits (ADR-047): fields take 200 characters; a refusal of the server is said in words', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByTestId('theme-add').click();
  await expect(page.getByTestId('theme-new-name')).toHaveAttribute('maxlength', '200');
  await page.getByTestId('theme-new-name').press('Escape');

  // The list is full: «Создать схему» stays on the list and says why; nothing is left behind.
  const refuse = (status: number, error: string) =>
    page.route('**/api/documents/*', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      await route.fulfill({ status, json: { error } });
    });
  await refuse(409, 'too-many-documents');
  await page.getByTestId('doc-create').click();
  await expect(page.getByTestId('library-error')).toHaveText(ui.library.errors.tooManyDocuments);
  await expect(page.getByTestId('library')).toBeVisible();
  await expect(page.getByTestId('doc-create')).toBeEnabled();
  await page.unroute('**/api/documents/*');
  await page.reload();
  await expect(page.getByTestId('library')).toBeVisible();
  await expect(page.getByTestId('library-away')).toHaveCount(0);

  // In the editor: the fields have the limit; a refused save names the cause and keeps the work.
  const id = await createOnServer(page, { ...circuitDoc(), title: 'До' });
  await page.goto(`/d/${id}`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await expect(page.getByTestId('title-input')).toHaveAttribute('maxlength', '200');
  await expect(page.getByTestId('subtitle-input')).toHaveAttribute('maxlength', '200');
  await refuse(400, 'title-too-long');
  await page.getByTestId('title-input').fill('После');
  await page.getByTestId('title-input').press('Enter');
  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.saveRefused['title-too-long']);
  // Once the server takes it, the same change goes through.
  await page.unroute('**/api/documents/*');
  await page.getByTestId('subtitle-input').fill('Занятие');
  await page.getByTestId('subtitle-input').press('Enter');
  await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.saved);
  const stored = await page.request.get(`/api/documents/${id}`);
  expect(((await stored.json()) as { body: { title: string } }).body.title).toBe('После');
});

test('limits (ADR-047): a schematic the server refuses to take stays in the list of this computer', async ({
  page,
}) => {
  const m = uniqueId('wait');
  const puts = '**/api/documents/*';
  const onPut = (answer: 'offline' | 'full') =>
    page.route(puts, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      if (answer === 'offline') return route.abort('internetdisconnected');
      await route.fulfill({ status: 409, json: { error: 'too-many-documents' } });
    });
  /** A schematic made while the server does not answer, then refused for a full list. */
  const refusedDoc = async (title: string): Promise<string> => {
    await onPut('offline');
    await page.goto('/');
    await page.getByTestId('doc-create').click();
    await expect(page.getByTestId('canvas')).toBeVisible();
    await page.getByTestId('title-input').fill(title);
    await page.getByTestId('title-input').press('Enter');
    await expect(page.getByTestId('save-status')).toHaveText(ui.editor.save.offline);
    const id = page.url().split('/d/')[1] ?? '';
    await page.unroute(puts);
    await onPut('full');
    await page.getByTestId('to-library').click();
    await expect(page.getByTestId('library-away')).toContainText(
      ui.library.tooManyWhileAway(title),
    );
    return id;
  };

  // It is in the list, marked as not sent, and opens with the work in it.
  const first = await refusedDoc(`Ждёт ${m}`);
  const row = page.locator(`[data-doc-id="${first}"]`);
  await expect(row).toContainText(`Ждёт ${m}`);
  await expect(row).toContainText(ui.library.notSent);
  expect((await page.request.get(`/api/documents/${first}`)).status()).toBe(404);
  await row.getByTestId('doc-open').click();
  await expect(page.getByTestId('doc-title')).toHaveText(`Ждёт ${m}`);
  await expect(page.getByTestId('save-status')).toHaveText(
    ui.editor.saveRefused['too-many-documents'],
  );
  // Room was made: the next visit of the list sends it under its own id.
  await page.unroute(puts);
  await page.getByTestId('to-library').click();
  await expect(row).toBeVisible();
  await expect(row).not.toContainText(ui.library.notSent);
  const stored = await page.request.get(`/api/documents/${first}`);
  expect(((await stored.json()) as { body: { title: string } }).body.title).toBe(`Ждёт ${m}`);

  // Another one is deleted from the row instead: it goes from this computer, nothing is sent.
  const second = await refusedDoc(`Лишняя ${m}`);
  const extra = page.locator(`[data-doc-id="${second}"]`);
  // A short list: the menu of a row closes when the page scrolls.
  await page.getByTestId('library-search').fill(m);
  await expect(page.getByTestId('doc-row')).toHaveCount(2);
  await extra.getByTestId('doc-menu').click();
  await page.getByTestId('doc-delete').click();
  await page.getByTestId('confirm-ok').click();
  await expect(extra).toHaveCount(0);
  await page.unroute(puts);
  await page.reload();
  await expect(page.getByTestId('library')).toBeVisible();
  await expect(extra).toHaveCount(0);
  expect((await page.request.get(`/api/documents/${second}`)).status()).toBe(404);
});

test('the author adds a student on «Ученики», blocks and unblocks them', async ({
  page,
  browser,
  baseURL,
}) => {
  const errors = watchErrors(page);
  const m = uniqueId('u')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(-20);
  await page.goto('/');
  await page.getByTestId('user-menu').click();
  await page.getByTestId('open-users').click();
  await expect(page.getByTestId('users')).toBeVisible();
  await page.getByTestId('new-name').fill('Вася');
  await page.getByTestId('new-login').fill(`v.${m}`);
  // ADR-043: 8+ characters with upper and lower case letters and digits.
  for (const weak of ['Short7', 'vasya-first-7', 'Vasya-first']) {
    await page.getByTestId('new-password').fill(weak);
    await page.getByTestId('new-create').click();
    await expect(page.getByTestId('add-student-error')).toHaveText(A.weakPassword);
  }
  await page.getByTestId('new-password').fill('Vasya-first-7');
  await page.getByTestId('new-create').click();
  await expect(page.getByTestId('users-notice')).toHaveText(ui.users.created(`v.${m}`));
  const row = page.locator(`[data-login="v.${m}"]`);
  await expect(row.getByTestId('user-state')).toHaveText(ui.users.active);

  const vasya = await stranger(browser, baseURL);
  await signIn(vasya, `V.${m}`, 'Vasya-first-7');

  await row.getByTestId('user-menu-row').click();
  await page.getByTestId('user-block').click();
  await page.getByTestId('confirm-ok').click();
  await expect(row.getByTestId('user-state')).toHaveText(ui.users.blocked);
  // The open session ends: the next request asks to sign in again.
  await vasya.reload();
  await expect(vasya.getByTestId('login')).toBeVisible();

  await row.getByTestId('user-menu-row').click();
  await page.getByTestId('user-block').click();
  await expect(row.getByTestId('user-state')).toHaveText(ui.users.active);
  await signIn(vasya, `v.${m}`, 'Vasya-first-7');
  await vasya.context().close();
  expect(errors).toEqual([]);
});

test('a student changes their password; signing out deletes the cache of this computer', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await addStudent(page, 'Коля');
  const kolya = await stranger(browser, baseURL);
  await signIn(kolya, student.login, student.password);
  await kolya.getByTestId('doc-create').click();
  await expect(kolya.getByTestId('canvas')).toBeVisible();
  await kolya.getByTestId('to-library').click();
  await expect(kolya.getByTestId('doc-row')).toHaveCount(1);

  await kolya.getByTestId('user-menu').click();
  await expect(kolya.getByTestId('open-users')).toHaveCount(0);
  await kolya.getByTestId('change-password').click();
  await kolya.getByTestId('password-current').fill(student.password);
  await kolya.getByTestId('password-new').fill('Kolya-new-pass-7');
  await kolya.getByTestId('password-again').fill('Kolya-new-pass-7');
  await kolya.getByTestId('password-save').click();
  await expect(kolya.getByTestId('user-notice')).toHaveText(A.passwordChanged);

  const userId = await kolya.evaluate(
    () => (JSON.parse(localStorage.getItem('ecde:user') ?? '{}') as { id: string }).id,
  );
  const dbs = () => kolya.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
  expect(await dbs()).toContain(`ecde-${userId}`);

  await kolya.getByTestId('user-menu').click();
  await kolya.getByTestId('sign-out').click();
  await expect(kolya.getByTestId('login')).toBeVisible();
  await expect.poll(dbs).not.toContain(`ecde-${userId}`);
  expect(await kolya.evaluate(() => localStorage.getItem('ecde:user'))).toBeNull();
  await signIn(kolya, student.login, 'Kolya-new-pass-7');
  await expect(kolya.getByTestId('doc-row')).toHaveCount(1);
  await kolya.context().close();
});

test('signing out with unsent changes asks first', async ({ page, browser, baseURL }) => {
  const student = await addStudent(page, 'Оля');
  const olya = await stranger(browser, baseURL);
  await signIn(olya, student.login, student.password);
  await olya.route('**/api/**', (r) =>
    r.request().url().endsWith('/api/logout') ? r.continue() : r.abort('internetdisconnected'),
  );
  await olya.getByTestId('doc-create').click();
  await expect(olya.getByTestId('canvas')).toBeVisible();
  await olya.getByTestId('to-library').click();
  await expect(olya.getByTestId('library-offline')).toBeVisible();
  await olya.getByTestId('user-menu').click();
  await olya.getByTestId('sign-out').click();
  await expect(olya.getByTestId('confirm-dialog')).toContainText(A.unsent(1));
  await olya.getByTestId('confirm-cancel').click();
  await expect(olya.getByTestId('library')).toBeVisible();
  await olya.context().close();
});

test('unsent changes cached before accounts become the author’s', async ({ page }) => {
  const m = uniqueId('mark');
  const id = uniqueId('legacy');
  // The bench page does not open the cache: the old database can be made as it was.
  await page.goto('/lab');
  await page.evaluate(
    ({ id, doc }) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('ecde', 2);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('drafts');
          req.result.createObjectStore('docs', { keyPath: 'id' });
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const tx = req.result.transaction('docs', 'readwrite');
          tx.objectStore('docs').put({
            id,
            doc,
            meta: null,
            base: null,
            themeId: null,
            dirty: true,
          });
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { id, doc: { ...circuitDoc(), title: `Не отправлена ${m}` } },
  );
  await page.goto('/');
  await expect(page.locator(`[data-doc-id="${id}"]`)).toBeVisible();
  const res = await page.request.get(`/api/documents/${id}`);
  expect(res.status()).toBe(200);
  expect(
    await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)),
  ).not.toContain('ecde');
});

test('signing out without a connection deletes nothing and says so', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await addStudent(page, 'Дима');
  const dima = await stranger(browser, baseURL);
  await signIn(dima, student.login, student.password);
  await dima.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await dima.getByTestId('user-menu').click();
  await dima.getByTestId('sign-out').click();
  await expect(dima.getByTestId('user-error')).toHaveText(A.signOutOffline);
  await expect(dima.getByTestId('library')).toBeVisible();
  expect(await dima.evaluate(() => localStorage.getItem('ecde:user'))).not.toBeNull();
  // Back online the session is still the student's: the sign-out is repeated, and then works.
  await dima.unroute('**/api/**');
  await dima.getByTestId('user-menu').click();
  await dima.getByTestId('sign-out').click();
  await expect(dima.getByTestId('login')).toBeVisible();
  await dima.reload();
  await expect(dima.getByTestId('login')).toBeVisible();
  await dima.context().close();
});

test('the session runs out with an unsent change: sign in again, the change reaches the server', async ({
  page,
  browser,
  baseURL,
}) => {
  const student = await addStudent(page, 'Лена');
  const lena = await stranger(browser, baseURL);
  await signIn(lena, student.login, student.password);
  const id = await createOnServer(lena, { ...circuitDoc(), title: 'До' });
  await lena.goto(`/d/${id}`);
  await expect(lena.getByTestId('canvas')).toBeVisible();
  // The session ends elsewhere (the author set a new password).
  const users = (await (await page.request.get('/api/users')).json()) as {
    users: { id: string; login: string }[];
  };
  const lenaId = users.users.find((u) => u.login === student.login)?.id ?? '';
  const reset = await page.request.patch(`/api/users/${lenaId}`, {
    data: { password: 'Lena-second-pass-7' },
  });
  expect(reset.status()).toBe(200);
  await lena.getByTestId('title-input').fill('После');
  await lena.getByTestId('title-input').press('Enter');
  await expect(lena.getByTestId('login')).toBeVisible();
  await expect(lena.getByTestId('login-notice')).toHaveText(A.expired);
  await lena.getByTestId('login-name').fill(student.login);
  await lena.getByTestId('login-password').fill('Lena-second-pass-7');
  await lena.getByTestId('login-submit').click();
  await expect(lena.getByTestId('canvas')).toBeVisible();
  await expect(lena.getByTestId('save-status')).toHaveText(ui.editor.save.saved, {
    timeout: 10_000,
  });
  const res = await lena.request.get(`/api/documents/${id}`);
  expect(((await res.json()) as { body: { title: string } }).body.title).toBe('После');
  await lena.context().close();
});

test('without a connection the last user of this computer works with their cache', async ({
  page,
}) => {
  const m = uniqueId('mark');
  const id = await createOnServer(page, { ...circuitDoc(), title: `Офлайн ${m}` });
  await page.goto(`/d/${id}`);
  await expect(page.getByTestId('canvas')).toBeVisible();
  await page.route('**/api/**', (r) => r.abort('internetdisconnected'));
  await page.goto('/');
  await expect(page.getByTestId('library-offline')).toBeVisible();
  await expect(page.getByTestId('user-menu')).toContainText('Автор');
  await expect(page.locator(`[data-doc-id="${id}"]`)).toBeVisible();
});

test('another tab signs in as somebody else: this tab’s change does not reach their workspace', async ({
  page,
  browser,
  baseURL,
}) => {
  const anna = await addStudent(page, 'Аня');
  const oleg = await addStudent(page, 'Олег');
  const first = await stranger(browser, baseURL);
  await signIn(first, anna.login, anna.password);
  const id = await createOnServer(first, { ...circuitDoc(), title: 'Схема Ани' });
  await first.goto(`/d/${id}`);
  await expect(first.getByTestId('canvas')).toBeVisible();
  // A second tab of the same browser: the cookie now belongs to Oleg.
  const second = await first.context().newPage();
  const res = await second.request.post('/api/login', {
    data: { login: oleg.login, password: oleg.password },
  });
  expect(res.status()).toBe(200);
  await first.getByTestId('title-input').fill('Правка Ани');
  await first.getByTestId('title-input').press('Enter');
  await expect(first.getByTestId('login')).toBeVisible();
  const olegs = (await (await second.request.get('/api/documents')).json()) as {
    documents: { title: string }[];
  };
  expect(olegs.documents.map((d) => d.title)).not.toContain('Правка Ани');
  expect(olegs.documents.map((d) => d.title)).not.toContain('Схема Ани');
  await first.context().close();
});

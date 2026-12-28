import { expect, test as setup } from '@playwright/test';
import { authState } from './auth-state.ts';
import { LOCAL_AUTHOR_PASSWORD } from '../scripts/password-sql.ts';

/** Signs in as the author (local password from scripts/local-setup.ts) and keeps the cookie. */
setup('sign in as the author', async ({ page }, info) => {
  const res = await page.request.post('/api/login', {
    data: { login: 'author', password: LOCAL_AUTHOR_PASSWORD },
  });
  expect(res.status(), await res.text()).toBe(200);
  await page.context().storageState({ path: authState(info.project.name.replace(/^setup-/, '')) });
});

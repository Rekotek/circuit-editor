import { defineConfig, devices } from '@playwright/test';
import { authState } from './e2e/auth-state.ts';

/**
 * Each browser gets its own Vite server and its own local D1, emptied at start: the two
 * browsers run in parallel, and a list that is global to a database (the order of themes)
 * must not see the other browser's rows. Tests never see the developer's schematics.
 */
const BROWSERS = [
  { name: 'chromium', port: 5318, device: devices['Desktop Chrome'] },
  { name: 'webkit', port: 5319, device: devices['Desktop Safari'] },
] as const;

const stateOf = (name: string) => `.wrangler/e2e-state/${name}`;

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results/e2e',
  fullyParallel: false,
  reporter: [['list']],
  use: { acceptDownloads: true },
  // Every spec runs signed in as the author: a setup project per browser signs in once and
  // keeps the session cookie (e2e/auth.setup.ts). Specs about signing in start without it.
  projects: BROWSERS.flatMap((b) => {
    const use = {
      ...b.device,
      viewport: { width: 1400, height: 1000 },
      baseURL: `http://localhost:${b.port}`,
    };
    return [
      { name: `setup-${b.name}`, testMatch: /auth\.setup\.ts/, use },
      {
        name: b.name,
        dependencies: [`setup-${b.name}`],
        use: { ...use, storageState: authState(b.name) },
      },
    ];
  }),
  webServer: BROWSERS.map((b) => ({
    command: `node scripts/local-setup.ts ${stateOf(b.name)} --clean && npx vite --port ${b.port} --strictPort`,
    env: { ECDE_STATE_DIR: stateOf(b.name), ECDE_VITE_CACHE: `node_modules/.vite-e2e-${b.name}` },
    url: `http://localhost:${b.port}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  })),
});

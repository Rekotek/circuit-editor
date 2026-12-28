import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Local D1 lives in .wrangler/state by default; e2e runs point ECDE_STATE_DIR at their own
// directory (the same one scripts/local-setup.ts applied the migrations to).
const stateDir = process.env.ECDE_STATE_DIR;
// Two e2e servers run at once: each optimizes the dependencies into its own directory.
const cacheDir = process.env.ECDE_VITE_CACHE;

export default defineConfig({
  plugins: [react(), cloudflare(stateDir ? { persistState: { path: stateDir } } : {})],
  assetsInclude: ['**/*.ttf'],
  ...(cacheDir ? { cacheDir } : {}),
});

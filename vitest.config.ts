import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts: unit tests run in Node without the Cloudflare plugin.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'worker/**/*.test.ts'],
  },
});

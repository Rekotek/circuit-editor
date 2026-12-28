/** The author's session cookie of one browser's run (written by e2e/auth.setup.ts). */
export const authState = (browser: string): string => `test-results/e2e-auth/${browser}.json`;

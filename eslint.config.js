import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist',
      '.wrangler',
      'test-results',
      'playwright-report',
      'worker-configuration.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Core modules must stay free of React and DOM (CLAUDE.md, architecture).
    files: [
      'src/units/**',
      'src/text/**',
      'src/scene/**',
      'src/model/**',
      'src/catalog/**',
      'src/commands/**',
      'src/editor/**',
    ],
    ignores: ['**/*.test.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: ['react', 'react-dom', 'react/*'] }] },
  },
  {
    // Renderers depend only on scene (CLAUDE.md); the PDF renderer is also React-free.
    files: ['src/render-pdf/**', 'src/render-svg/**'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/units',
                '**/units/*',
                '**/text',
                '**/text/*',
                '**/model/*',
                '**/catalog/*',
              ],
              message: 'Renderers import only from scene.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/render-pdf/**'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/units',
                '**/units/*',
                '**/text',
                '**/text/*',
                '**/model/*',
                '**/catalog/*',
              ],
              message: 'Renderers import only from scene.',
            },
            {
              group: ['react', 'react-dom', 'react/*'],
              message: 'The PDF renderer is React-free.',
            },
          ],
        },
      ],
    },
  },
  {
    // Tests index into arrays whose length they have just asserted.
    files: ['**/*.test.ts', '**/*.test.tsx', 'src/test-support/**', 'e2e/**', 'scripts/**'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  prettier,
);

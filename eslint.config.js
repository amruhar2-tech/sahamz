import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'packages/web/dist/**'] },
  {
    // Node runtime globals. Declared explicitly rather than pulling in the `globals`
    // package for six identifiers.
    languageOptions: {
      globals: {
        process: 'readonly', console: 'readonly', fetch: 'readonly',
        URL: 'readonly', Buffer: 'readonly', setTimeout: 'readonly',
        clearTimeout: 'readonly', structuredClone: 'readonly',
      },
    },
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // `x == null` is the idiomatic null-OR-undefined check and is exactly what we
      // want when a provider may send either. Everything else must be strict.
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    // docs/ARCHITECTURE.md §2 — the core is pure. scripts/check-purity.mjs is the
    // authoritative check (it catches Date.now and fetch too); this makes the most
    // common violation fail in the editor rather than only in CI.
    // The SHIPPED module must be pure. A test may read a fixture from disk — it is not
    // part of the analytical path and cannot leak a clock read into a backtest.
    files: ['packages/core/**/*.ts'],
    ignores: ['packages/core/**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [
          { name: 'pg', message: 'packages/core must be pure — no database access.' },
          { name: 'node:fs', message: 'packages/core must be pure — no filesystem access.' },
          { name: 'fs', message: 'packages/core must be pure — no filesystem access.' },
        ],
      }],
      'no-restricted-globals': ['error',
        { name: 'fetch', message: 'packages/core must be pure — no network access.' },
      ],
    },
  },
  {
    // CLI entry points and jobs print to stdout by design; that is their interface.
    files: ['scripts/**/*.mjs', '**/*.test.ts', 'packages/db/src/migrate.ts', 'packages/jobs/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
)

import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/src/**/*.test.tsx', 'test/**/*.test.ts'],
    // `fold.test.ts` drives headless Chromium and boots a Vite server, so it needs more
    // than the default 5s per hook. It is the only test in the repository that does.
    hookTimeout: 120_000,
    // `node` everywhere except the component tests. A DOM for the whole suite would be
    // slower and would let a pure-core test accidentally depend on one — `packages/core`
    // may not touch a browser API any more than it may touch the clock.
    environment: 'node',
    environmentMatchGlobs: [['packages/web/src/**/*.test.tsx', 'jsdom']],
    // Unmounts React trees between tests. Vitest runs without globals, so Testing
    // Library cannot register its own cleanup — see the file.
    setupFiles: ['packages/web/src/test-setup.ts'],
    restoreMocks: true,
  },
})

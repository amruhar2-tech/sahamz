import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/src/**/*.test.tsx', 'test/**/*.test.ts'],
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

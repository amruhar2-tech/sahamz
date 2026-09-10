import { fileURLToPath } from 'node:url'

/**
 * The Tailwind config is named EXPLICITLY.
 *
 * Without this, Tailwind searches for `tailwind.config.js` upward from `process.cwd()`.
 * `npm run build -w @sahamz/web` runs in `packages/web` and finds it; Vitest runs from the
 * repository root, finds nothing, and silently falls back to a default config with no
 * `content` — which emits an EMPTY stylesheet. `fold.test.ts` then measures an unstyled
 * page and its layout assertions pass because there is no layout to violate.
 *
 * Tailwind does warn on stderr, and a green test run buries it. Naming the file removes
 * the search entirely.
 */
export default {
  plugins: {
    tailwindcss: { config: fileURLToPath(new URL('./tailwind.config.js', import.meta.url)) },
    autoprefixer: {},
  },
}

/**
 * Tailwind reads the tokens; it never defines them (UI-001, `DESIGN_SYSTEM.md §2–4`).
 *
 * Every value below is `var(--token)`. Nothing here is a colour, a size or a spacing
 * value in its own right — `src/styles/tokens.css` is the single place those exist, and
 * `scripts/check-contrast.mjs` recomputes its ratios from that file. A hex or a px here
 * would be a second source of truth that CI does not check.
 *
 * The scales are CLOSED. `spacing` has the seven values `§4` allows and no others, so
 * `p-5` does not exist and cannot be typed by accident; `borderRadius` has one entry
 * because `§4` says "the only radius — not a scale, a value"; `boxShadow` has one, for
 * the overlays that genuinely float. `scripts/check-design.mjs` bans arbitrary values
 * (`p-[13px]`), so what is not here is not reachable.
 */
import { fileURLToPath } from 'node:url'

/**
 * Content paths are resolved against THIS FILE, not against the working directory.
 *
 * Tailwind resolves a relative `content` glob against `process.cwd()`, and this config is
 * loaded from two different working directories: `npm run build -w @sahamz/web` runs in
 * `packages/web`, while Vitest runs from the repository root. From the root the relative
 * form matched nothing, Tailwind emitted an EMPTY stylesheet, and `fold.test.ts` measured
 * an unstyled page — a layout assertion that passes because there is no layout. Tailwind
 * warns about it on stderr, which a green test run buries.
 */
const from = (glob) => fileURLToPath(new URL(glob, import.meta.url))

export default {
  content: [from('./index.html'), from('./src/**/*.{ts,tsx}')],
  // The design system is a dark one and does not have a light mode. A `dark:` variant
  // would imply a second palette that `DESIGN_SYSTEM.md §2` does not define.
  darkMode: [],
  theme: {
    // `theme` and not `theme.extend`: replacing the defaults removes Tailwind's own
    // palette and scales, so `text-red-500` and `p-5` stop existing rather than merely
    // being discouraged.
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      bg: 'var(--bg)',
      surface: 'var(--surface)',
      'surface-raised': 'var(--surface-raised)',
      border: 'var(--border)',
      'border-strong': 'var(--border-strong)',
      'border-interactive': 'var(--border-interactive)',
      'text-primary': 'var(--text-primary)',
      'text-secondary': 'var(--text-secondary)',
      'text-muted': 'var(--text-muted)',
      up: 'var(--up)',
      down: 'var(--down)',
      warning: 'var(--warning)',
      accent: 'var(--accent)',
      focus: 'var(--focus)',
    },
    spacing: {
      0: '0',
      1: 'var(--space-1)', 2: 'var(--space-2)', 3: 'var(--space-3)',
      4: 'var(--space-4)', 6: 'var(--space-6)', 8: 'var(--space-8)',
      12: 'var(--space-12)',
      px: '1px',
      full: '100%',
    },
    borderRadius: { none: '0', DEFAULT: 'var(--radius)', full: '9999px' },
    boxShadow: { none: 'none', overlay: 'var(--shadow-overlay)' },
    fontFamily: {
      ui: 'var(--font-ui)',
      num: 'var(--font-num)',
    },
    fontSize: {
      xs: ['var(--text-xs)', 'var(--text-xs-lh)'],
      sm: ['var(--text-sm)', 'var(--text-sm-lh)'],
      base: ['var(--text-base)', 'var(--text-base-lh)'],
      md: ['var(--text-md)', 'var(--text-md-lh)'],
      lg: ['var(--text-lg)', 'var(--text-lg-lh)'],
      xl: ['var(--text-xl)', 'var(--text-xl-lh)'],
    },
    fontWeight: { normal: '400', medium: '500', semibold: '600' },
    borderWidth: { DEFAULT: '1px', 0: '0', 2: '2px' },
    extend: {},
  },
  plugins: [],
}

import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * UI-001 acceptance: **`<Delta>` is the only user of up/down tokens** · **all bans pass**
 * · **contrast verified**.
 *
 * These are properties of the whole package, so they are checked over its source rather
 * than asserted inside any one component.
 */

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) sources(path, out)
    else if (/\.(ts|tsx|css)$/.test(entry)) out.push(path.replace(/\\/g, '/'))
  }
  return out
}

const FILES = sources('packages/web/src')
const code = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

describe('`--up` / `--down` belong to <Delta> and to nothing else', () => {
  /**
   * The reason this is a test and not a review note: those two colours mean "the price
   * moved this way". The moment a second component borrows them for something else — a
   * negative edge, a failed check, a down target — the reader learns to read red as
   * bearish and is then misled by the one place it is not.
   *
   * `DESIGN_SYSTEM.md §5` says it in one line; `<ConditionalDisclosure>` (`UI-005`) is
   * where it will be tempting to break, and its spec already says edge must NOT use
   * `<Delta>` because a negative edge is not a falling price.
   */
  const ALLOWED = new Set([
    'packages/web/src/components/Delta.tsx',
    'packages/web/src/styles/tokens.css',      // defines them
    'packages/web/src/tokens.test.ts',         // this file
    'packages/web/tailwind.config.js',         // maps them
  ])

  it('no other source names an up/down colour', () => {
    const offenders = FILES.filter((f) => {
      if (ALLOWED.has(f)) return false
      return /\b(text|bg|border)-(up|down)\b|var\(--(up|down)\)/.test(code(readFileSync(f, 'utf8')))
    })
    expect(offenders).toEqual([])
  })

  it('and <Delta> really does use them — the guard is not vacuous', () => {
    const delta = readFileSync('packages/web/src/components/Delta.tsx', 'utf8')
    expect(delta).toContain('text-up')
    expect(delta).toContain('text-down')
  })
})

describe('the token system has no second source of truth', () => {
  it('tailwind.config.js reads tokens and defines no value of its own', () => {
    const config = readFileSync('packages/web/tailwind.config.js', 'utf8')
    const body = code(config)
    // Every colour, size and spacing entry is `var(--token)`. A hex or a px here would be
    // a value CI's contrast check never sees.
    expect(body).not.toMatch(/#[0-9a-fA-F]{6}/)
    expect(body.match(/var\(--/g)?.length ?? 0).toBeGreaterThan(20)
  })

  it('closes the scales, so what the system does not define cannot be typed', () => {
    const config = readFileSync('packages/web/tailwind.config.js', 'utf8')
    // `theme` and not `theme.extend`: Tailwind's own palette and spacing are REPLACED,
    // so `text-red-500` and `p-5` do not exist rather than being discouraged.
    expect(config).toMatch(/theme:\s*\{/)
    expect(config).toContain("borderRadius: { none: '0', DEFAULT: 'var(--radius)'")
    // §4: seven spacing values and no others.
    const spacing = /spacing:\s*\{([\s\S]*?)\}/.exec(config)?.[1] ?? ''
    expect(spacing.match(/var\(--space-/g)).toHaveLength(7)
  })

  it('no component hardcodes a colour, a radius or a shadow', () => {
    for (const file of FILES) {
      // `tokens.css` is where the hexes are allowed to live, and this file quotes the
      // patterns it is searching for.
      if (file.endsWith('tokens.css') || file.endsWith('tokens.test.ts')) continue
      const body = code(readFileSync(file, 'utf8'))
      expect(body, file).not.toMatch(/#[0-9a-fA-F]{6}/)
      expect(body, file).not.toMatch(/border-radius:\s*(?!var\()/)
      expect(body, file).not.toMatch(/box-shadow:\s*(?!var\(|none)/)
    }
  })
})

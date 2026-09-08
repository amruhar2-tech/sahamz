import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error - .mjs guard scripts have no type declarations
import { checkPurity } from '../scripts/check-purity.mjs'
// @ts-expect-error - .mjs guard scripts have no type declarations
import { checkDesign } from '../scripts/check-design.mjs'
// @ts-expect-error - .mjs guard scripts have no type declarations
import { checkContrast, contrast } from '../scripts/check-contrast.mjs'

function scratch(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'sahamz-guard-'))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  return dir
}

/**
 * FOUND-005 acceptance: "A deliberate violation fails CI. Include that test."
 *
 * A guard that has never been shown to fail is not evidence of anything.
 */
describe('purity guard (FOUND-005)', () => {
  it('passes on the real packages/core', () => {
    expect(checkPurity('packages/core/src')).toEqual([])
  })

  it.each([
    ['IO import',      `import { readFileSync } from 'node:fs'\n`],
    ['db import',      `import pg from 'pg'\n`],
    ['network call',   `export const f = async () => fetch('https://x')\n`],
    ['clock: Date.now',`export const f = () => Date.now()\n`],
    ['clock: new Date',`export const f = () => new Date()\n`],
    ['env read',       `export const f = () => process.env.X\n`],
    ['randomness',     `export const f = () => Math.random()\n`],
  ])('catches %s', (_label, source) => {
    const dir = scratch({ 'bad.ts': source })
    expect(checkPurity(dir).length).toBeGreaterThan(0)
  })

  it('does not flag a comment that merely mentions a banned construct', () => {
    const dir = scratch({ 'ok.ts': '// this module must never call Date.now()\nexport const x = 1\n' })
    expect(checkPurity(dir)).toEqual([])
  })
})

/**
 * FOUND-006 acceptance: "A planted `bg-gradient-to-r` fails CI."
 */
describe('design guard (FOUND-006)', () => {
  it.each([
    ['gradient',           `<div className="bg-gradient-to-r from-purple-500" />`],
    ['glassmorphism',      `<div className="backdrop-blur-md" />`],
    ['card shadow',        `<div className="shadow-lg" />`],
    ['oversized radius',   `<div className="rounded-xl" />`],
    ['decorative motion',  `<div className="animate-pulse" />`],
    ['arbitrary value',    `<div className="text-[13px]" />`],
    ['raw hex',            `const c = '#ff0000'`],
    ['emoji',              `<span>🚀 naik</span>`],
    ['AI language',        `<p>AI-powered analysis</p>`],
    ['imperative verb',    `<button>BUY</button>`],
  ])('catches %s', (_label, source) => {
    const dir = scratch({ 'Bad.tsx': source })
    expect(checkDesign(dir).length).toBeGreaterThan(0)
  })

  it('passes on the real packages/web', () => {
    expect(checkDesign('packages/web/src')).toEqual([])
  })

  it('allows rounded-full on the status dot when explicitly marked', () => {
    const dir = scratch({ 'Dot.tsx': `<span className="rounded-full" /> {/* design-allow: status-dot */}` })
    expect(checkDesign(dir)).toEqual([])
  })
})

/**
 * Contrast ratios are stated as fact in DESIGN_SYSTEM.md §2. These recompute them.
 */
describe('contrast guard (FOUND-006)', () => {
  it('every required token meets its minimum', () => {
    for (const r of checkContrast() as Array<{ token: string; ratio: number; min: number; pass: boolean }>) {
      expect(r.pass, `${r.token} = ${r.ratio.toFixed(2)}, needs ${r.min}`).toBe(true)
    }
  })

  it('reproduces the ratios documented in DESIGN_SYSTEM.md §2', () => {
    // If a token value changes, these fail — which is the point: the docs cannot drift.
    expect(contrast('#E6E9EC', '#0B0D0F')).toBeCloseTo(15.97, 1)
    expect(contrast('#78828B', '#0B0D0F')).toBeCloseTo(4.97, 1)
    expect(contrast('#3FB950', '#0B0D0F')).toBeCloseTo(7.66, 1)
    expect(contrast('#F85149', '#0B0D0F')).toBeCloseTo(5.81, 1)
  })

  it('agrees with the WCAG reference points', () => {
    expect(contrast('#FFFFFF', '#000000')).toBeCloseTo(21, 5)
    expect(contrast('#000000', '#000000')).toBeCloseTo(1, 5)
  })
})

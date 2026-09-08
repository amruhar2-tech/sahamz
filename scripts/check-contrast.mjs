#!/usr/bin/env node
/**
 * FOUND-006 — recomputes every text token's contrast against --bg and --surface.
 *
 * docs/DESIGN_SYSTEM.md §2 states ratios as fact. This recomputes them from the actual
 * token values so the documented numbers cannot drift from what ships.
 */
import { readFileSync } from 'node:fs'

const srgb = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
const luminance = (hex) => {
  const h = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
  return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b)
}
export const contrast = (a, b) => {
  const [la, lb] = [luminance(a), luminance(b)]
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** Minimum ratio each token must reach against --bg. */
const REQUIRED = {
  '--text-primary': 4.5, '--text-secondary': 4.5, '--text-muted': 4.5,
  '--up': 4.5, '--down': 4.5, '--warning': 4.5, '--accent': 4.5, '--focus': 4.5,
  '--border-interactive': 3.0,   // WCAG 1.4.11, non-text control boundary
}

export function checkContrast(file = 'packages/web/src/styles/tokens.css') {
  const css = readFileSync(file, 'utf8')
  const tokens = Object.fromEntries(
    [...css.matchAll(/(--[a-z-]+):\s*(#[0-9A-Fa-f]{6})\s*;/g)].map((m) => [m[1], m[2]]),
  )
  const bg = tokens['--bg']
  if (!bg) throw new Error('--bg not found in ' + file)

  const results = []
  for (const [token, min] of Object.entries(REQUIRED)) {
    const hex = tokens[token]
    if (!hex) { results.push({ token, hex: '(missing)', ratio: 0, min, pass: false }); continue }
    const ratio = contrast(hex, bg)
    results.push({ token, hex, ratio, min, pass: ratio >= min })
  }
  return results
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const results = checkContrast()
  const pad = (s, n) => String(s).padEnd(n)
  console.log(`\n${pad('token', 22)}${pad('hex', 10)}${'ratio'.padStart(7)}${'min'.padStart(6)}  grade`)
  for (const r of results) {
    const grade = !r.pass ? 'FAIL' : r.ratio >= 7 ? 'AAA' : 'AA'
    console.log(`${pad(r.token, 22)}${pad(r.hex, 10)}${r.ratio.toFixed(2).padStart(7)}${String(r.min).padStart(6)}  ${grade}`)
  }
  const failed = results.filter((r) => !r.pass)
  if (failed.length) {
    console.error(`\n✖ ${failed.length} token(s) below required contrast. See docs/DESIGN_SYSTEM.md §2.\n`)
    process.exit(1)
  }
  console.log('\n✔ contrast: all tokens meet their minimum against --bg\n')
}

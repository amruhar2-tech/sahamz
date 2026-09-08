#!/usr/bin/env node
/**
 * FOUND-005 — packages/core must stay pure. See docs/ARCHITECTURE.md §2.
 *
 * An impure core is not a style problem. A function that can read the clock or the
 * network can silently depend on "now", and that is precisely how look-ahead leakage
 * enters a backtest (docs/METHODOLOGY.md §9).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const BANNED = [
  { pattern: /\bfrom\s+['"](pg|postgres|node:fs|fs|node:http|http|node:https|https|node:net)['"]/, why: 'IO import' },
  { pattern: /\brequire\s*\(\s*['"](pg|node:fs|fs)['"]/,                                            why: 'IO require' },
  { pattern: /\bfetch\s*\(/,                                                                        why: 'network call' },
  { pattern: /\bDate\.now\s*\(/,                                                                    why: 'reads the clock' },
  { pattern: /\bnew\s+Date\s*\(\s*\)/,                                                              why: 'reads the clock' },
  { pattern: /\bprocess\.env\b/,                                                                    why: 'reads environment' },
  { pattern: /\bMath\.random\s*\(/,                                                                 why: 'non-deterministic' },
]

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    // Tests are excluded: the SHIPPED module must be pure, and a test that reads a
    // fixture from disk is not part of the analytical path. The distinction matters —
    // without fixtures we could not verify the math against real recorded data.
    else if (/\.(ts|tsx|js|mjs)$/.test(entry) && !/\.test\.(ts|tsx|js|mjs)$/.test(entry)) out.push(p)
  }
  return out
}

export function checkPurity(root) {
  const violations = []
  let files
  try { files = walk(root) } catch { return violations }
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return   // comments describe the rule; they are not violations
      for (const { pattern, why } of BANNED) {
        if (pattern.test(line)) {
          violations.push({ file: relative(process.cwd(), file), line: i + 1, why, text: line.trim() })
        }
      }
    })
  }
  return violations
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2] ?? 'packages/core/src'
  const v = checkPurity(target)
  if (v.length) {
    console.error(`\n✖ packages/core must be pure — ${v.length} violation(s):\n`)
    for (const x of v) console.error(`  ${x.file}:${x.line}  ${x.why}\n    ${x.text}`)
    console.error('\nSee docs/ARCHITECTURE.md §2.\n')
    process.exit(1)
  }
  console.log(`✔ purity: ${target} is clean`)
}

#!/usr/bin/env node
/**
 * FOUND-006 — enforces docs/DESIGN_SYSTEM.md §1 and docs/PRD.md §7.
 *
 * "Do not make it look AI-generated" is not a constraint a model can fail loudly, so it
 * is encoded here as greps that break the build.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'

const RULES = [
  { id: 'gradient',     pattern: /gradient/i,                                    why: 'gradients are the strongest slop marker (DESIGN_SYSTEM §1)' },
  { id: 'glass',        pattern: /backdrop-blur|bg-opacity-|backdrop-filter/,    why: 'glassmorphism' },
  { id: 'shadow',       pattern: /\bshadow-(?!overlay\b)[a-z0-9]+/,              why: 'only --shadow-overlay is allowed; panels use borders' },
  { id: 'radius',       pattern: /\brounded-(lg|xl|2xl|3xl)\b/,                  why: 'radius is 2px; nothing larger' },
  { id: 'rounded-full', pattern: /\brounded-full\b/,                             why: 'permitted only on the status dot — add an eslint-style allow comment if that is what this is', allowComment: 'design-allow: status-dot' },
  { id: 'animation',    pattern: /\banimate-(pulse|bounce|ping)\b/,              why: 'motion as decoration' },
  { id: 'spin',         pattern: /\banimate-spin\b/,                             why: 'permitted only inside Spinner', allowComment: 'design-allow: spinner' },
  { id: 'arbitrary',    pattern: /class(Name)?=["'`][^"'`]*\[[^\]]+\]/,          why: 'arbitrary Tailwind values escape the token system' },
  { id: 'raw-hex',      pattern: /#[0-9a-fA-F]{6}\b/,                            why: 'raw hex colour; use a token', skipFiles: [/tokens\.css$/] },
  { id: 'emoji',        pattern: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u,      why: 'no emoji in UI (PRD2 §30)' },
  { id: 'ai-language',  pattern: /\b(AI[- ]powered|powered by AI|magic|guaranteed|dijamin|cuan)\b/i, why: 'banned product language (PRD §7)' },
  { id: 'imperative',   pattern: /["'>\s](BUY|SELL|beli sekarang|jual sekarang)["'<\s]/,             why: 'the product describes evidence; it never instructs (PRD §4.1)' },
]

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (/\.(ts|tsx|js|jsx|css|html)$/.test(entry)) out.push(p)
  }
  return out
}

export function checkDesign(root) {
  const violations = []
  if (!existsSync(root)) return violations
  for (const file of walk(root)) {
    const rel = relative(process.cwd(), file)
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, i) => {
      for (const rule of RULES) {
        if (rule.skipFiles?.some((re) => re.test(file))) continue
        if (rule.allowComment && line.includes(rule.allowComment)) continue
        if (rule.pattern.test(line)) {
          violations.push({ file: rel, line: i + 1, id: rule.id, why: rule.why, text: line.trim().slice(0, 100) })
        }
      }
    })
  }
  return violations
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2] ?? 'packages/web/src'
  const v = checkDesign(target)
  if (v.length) {
    console.error(`\n✖ design system — ${v.length} violation(s):\n`)
    for (const x of v) console.error(`  ${x.file}:${x.line}  [${x.id}] ${x.why}\n    ${x.text}`)
    console.error('\nSee docs/DESIGN_SYSTEM.md §1.\n')
    process.exit(1)
  }
  console.log(`✔ design: ${target} is clean`)
}

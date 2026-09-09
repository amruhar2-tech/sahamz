import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * PROB-004 acceptance: **the backtest never reads `base_rates`**.
 *
 * `DATA_MODEL.md §8`: the view spans all history, so it includes the future relative to
 * older analogues. Descriptive and correct for display; a look-ahead leak inside a
 * walk-forward run. `BACK-004` owns the assertion about the backtest's own base rate
 * once `BACK-001` exists. This is the cheaper half — the view has exactly one reader, so
 * a second one has to be added deliberately and shows up here rather than in a
 * calibration curve three phases later.
 *
 * Extended by `BACK-001`: the harness now exists, so the guard also pins that IT does
 * not read the view. What it cannot yet check is that the base rate the backtest does
 * use was computed from data <= t — there is no such implementation to check, by design
 * (`packages/jobs/src/backtest.ts`), and that assertion belongs to `BACK-004` with it.
 */

const ALLOWED = new Set([
  'packages/db/migrations/007_base_rates.sql',        // creates it
  'packages/db/migrations/011_base_rates_full_surface.sql', // extends it (PROB-004)
  'packages/db/migrations/008_app_role.sql',          // grants SELECT
  'packages/jobs/src/cli.ts',                         // refreshes it after compute
  'packages/jobs/src/analogues.ts',                   // THE reader
  'packages/core/src/edge.ts',                        // names it in prose only — see below
  'packages/core/src/analysis.ts',                    // names it in prose only — see below
  'packages/jobs/src/backtest.ts',                    // names it in prose only — see below
  'packages/jobs/src/backtest.test.ts',               // asserts the harness does not read it
  'test/base-rates.test.ts',                          // this file
])

/** Actual SQL access, as opposed to a comment that names the view. */
const ACCESS = /\b(from|join|into|update)\s+base_rates\b|\bbase_rates\b\s*(where|set)\b|refresh\s+materialized\s+view(\s+concurrently)?\s+base_rates\b|(create|drop)\s+materialized\s+view(\s+if\s+exists)?\s+base_rates\b|grant[^;]*\bon\s+base_rates\b/i

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '.git') continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) sources(path, out)
    else if (/\.(ts|tsx|mjs|sql)$/.test(entry)) out.push(path)
  }
  return out
}

describe('base_rates has exactly one reader (PROB-004)', () => {
  const referencing = sources('packages')
    .concat(sources('test'))
    .filter((f) => readFileSync(f, 'utf8').includes('base_rates'))
    .map((f) => f.replace(/\\/g, '/'))

  it('is referenced only where it is created, granted, refreshed or read', () => {
    expect(referencing.filter((f) => !ALLOWED.has(f))).toEqual([])
  })

  it('is actually read somewhere — the guard must not pass by finding nothing', () => {
    expect(referencing).toContain('packages/jobs/src/analogues.ts')
  })

  it('is QUERIED from exactly one place, comments aside', () => {
    // `packages/core/src/edge.ts` names the view in its header to explain why the
    // backtest must not use it. Prose is not access, and core cannot query anything
    // anyway (FOUND-005), so the sharper check is for SQL that touches it.
    const queried = sources('packages')
      .filter((f) => ACCESS.test(readFileSync(f, 'utf8')))
      .map((f) => f.replace(/\\/g, '/'))
      .sort()
    expect(queried).toEqual([
      'packages/db/migrations/007_base_rates.sql',
      'packages/db/migrations/008_app_role.sql',
      'packages/db/migrations/011_base_rates_full_surface.sql',
      'packages/jobs/src/analogues.ts',
      'packages/jobs/src/cli.ts',
    ])
  })

  it('is not read by the walk-forward harness, which is the point (BACK-001)', () => {
    // The half of BACK-004 that can be enforced the moment the harness exists. The
    // harness names the view in its header to explain why it must not touch it, so the
    // check is for SQL access rather than for the string — prose is not access.
    const harness = readFileSync('packages/jobs/src/backtest.ts', 'utf8')
    expect(harness).toContain('base_rates')
    expect(ACCESS.test(harness)).toBe(false)
    // And it cannot substitute one: the base rate is an injected parameter, required
    // exactly when the run stores, and BACK-001 ships no implementation of the port.
    expect(harness).toContain('export interface BaseRateSource')
  })

  it('carries its leak caveat in the migration that defines it', () => {
    const sql = readFileSync('packages/db/migrations/011_base_rates_full_surface.sql', 'utf8')
    expect(sql).toMatch(/BACKTEST must never read it/)
    expect(sql).toMatch(/BACK-004/)
  })
})

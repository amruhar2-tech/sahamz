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
 * Extended by `BACK-001`: the harness exists, so the guard also pins that IT does not
 * read the view.
 *
 * Extended by `BACK-004`, which closes the other half three ways. The backtest now has an
 * honest base rate (`packages/core/src/baserate.ts`) and this file pins that the harness
 * uses it; the harness refuses SQL naming the view **at run time**, which a grep over
 * source cannot do; and that `pointInTimeBaseRates` uses only data <= t is not asserted
 * here at all but proved in `packages/core/src/baserate.test.ts`, because it is a
 * property of a computation rather than of a file.
 */

const ALLOWED = new Set([
  'packages/db/migrations/007_base_rates.sql',        // creates it
  'packages/db/migrations/011_base_rates_full_surface.sql', // extends it (PROB-004)
  'packages/db/migrations/008_app_role.sql',          // grants SELECT
  'packages/jobs/src/cli.ts',                         // refreshes it after compute
  'packages/db/src/analysis-query.ts',                // names it in prose only (ADR-020)
  'packages/api/src/stocks.ts',                      // names it in prose only (ADR-020)
  'packages/core/src/edge.ts',                        // names it in prose only — see below
  'packages/core/src/analysis.ts',                    // names it in prose only — see below
  'packages/core/src/baserate.ts',                    // the point-in-time replacement (BACK-004)
  'packages/core/src/baserate.test.ts',               // names it in prose only
  'packages/jobs/src/backtest.ts',                    // names it in prose; refuses it at runtime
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

  it('is actually referenced somewhere — the guard must not pass by finding nothing', () => {
    expect(referencing).toContain('packages/db/src/analysis-query.ts')
    expect(referencing).toContain('packages/jobs/src/cli.ts')
  })

  it('is QUERIED only where it is created, granted and refreshed (ADR-020)', () => {
    // `packages/core/src/edge.ts` names the view in its header to explain why the
    // backtest must not use it. Prose is not access, and core cannot query anything
    // anyway (FOUND-005), so the sharper check is for SQL that touches it.
    //
    // Test files are excluded, and only here. `BACK-004`'s runtime guard is proved by
    // feeding it `SELECT * FROM base_rates` and watching it refuse, so that suite must
    // contain the string — as a statement that is never issued. Tests remain covered by
    // the ALLOWED list above, which is what stops a new one appearing unnoticed.
    const queried = sources('packages')
      .filter((f) => !/\.test\.ts$/.test(f))
      .filter((f) => ACCESS.test(readFileSync(f, 'utf8')))
      .map((f) => f.replace(/\\/g, '/'))
      .sort()
    expect(queried).toEqual([
      'packages/db/migrations/007_base_rates.sql',
      'packages/db/migrations/008_app_role.sql',
      'packages/db/migrations/011_base_rates_full_surface.sql',
      'packages/jobs/src/cli.ts',
    ])
  })

  /**
   * `ADR-020`, `PROD-002`. The list above lost `analogues.ts` and that is the whole
   * point, so it is asserted here rather than left to be read off an absence.
   *
   * `ADR-018` made the base rate the published claim. A published claim has to be the
   * quantity that was measured — 421,659 walk-forward predictions scored
   * `pointInTimeBaseRates`, and nothing ever validated the view — and the two disagree by
   * 7.35pp on PLTR at H=30, where a third of the outcome rows precede the bar-500
   * eligibility floor the view does not apply.
   *
   * So the view now has ZERO readers on any path that reaches a user. It is created,
   * granted and refreshed, and it is a diagnostic. The refresh stays: `ADR-020` kept it
   * for reconciliation, and dropping the refresh would leave a stale artifact behind
   * that looks live.
   */
  it('is read by NOTHING that reaches a user — display uses the measured one', () => {
    // Both display paths: the CLI (`analogues.ts`) and the dashboard (`API-003`).
    const dashboard = readFileSync('packages/api/src/stocks.ts', 'utf8')
    expect(dashboard).toContain('base_rates')        // names it in prose, to say why not
    expect(ACCESS.test(dashboard)).toBe(false)       // and does not query it
    expect(dashboard).toContain('publishableBaseRates(candidates, asOf, DASHBOARD_HORIZON)')

    // The ONE live path since `API-004`; the CLI and the API both call it.
    const display = readFileSync('packages/db/src/analysis-query.ts', 'utf8')
    expect(display).toContain('base_rates')          // names it in prose, to say why not
    expect(ACCESS.test(display)).toBe(false)         // and does not query it
    expect(display).toContain('publishableBaseRates(candidates, request.queryDate, request.horizon)')
    // The same array feeds the search and the base rate, so they cannot be two
    // populations that merely agree (`METHODOLOGY.md §10`, "the same eligible history").
    expect(display).toContain('const candidates = rows.map(rowToCandidate)')
    expect(display).not.toContain('SELECT_BASE_RATES')
  })

  it('still has its refresh, because it is kept as a diagnostic (ADR-020)', () => {
    expect(ACCESS.test(readFileSync('packages/jobs/src/cli.ts', 'utf8'))).toBe(true)
  })

  it('is not read by the walk-forward harness, which is the point (BACK-001)', () => {
    // The harness names the view in its header to explain why it must not touch it, so
    // the check is for SQL access rather than for the string — prose is not access.
    const harness = readFileSync('packages/jobs/src/backtest.ts', 'utf8')
    expect(harness).toContain('base_rates')
    expect(ACCESS.test(harness)).toBe(false)
    expect(harness).toContain('export interface BaseRateSource')
  })

  it('is refused at RUN TIME, not only by this grep (BACK-004)', () => {
    // A static guard cannot see a statement assembled at run time or reached through
    // another module. The harness routes every query through `guarded()`, which throws
    // on SQL naming the view — so a second reader has to get past this file AND the run.
    const harness = readFileSync('packages/jobs/src/backtest.ts', 'utf8')
    expect(harness).toMatch(/FORBIDDEN_IN_A_RUN = \/\\bbase_rates\\b\/i/)
    expect(harness).toMatch(/const db = guarded\(pool\)/)
    expect(harness).toMatch(/const client = guarded\(raw\)/)
  })

  it('has an honest replacement, and the backtest uses that one (BACK-004)', () => {
    // The guard above says what the backtest must not read. This says what it does read,
    // so the pair cannot both be satisfied by a backtest that has no base rate at all.
    const baserate = readFileSync('packages/core/src/baserate.ts', 'utf8')
    expect(ACCESS.test(baserate)).toBe(false)
    expect(baserate).toContain('export function pointInTimeBaseRates')
    // It is computed from the pool, by the same predicate the search uses.
    expect(baserate).toContain('eligibleCandidates(candidates, queryDate, options)')
    const harness = readFileSync('packages/jobs/src/backtest.ts', 'utf8')
    expect(harness).toContain('POINT_IN_TIME_BASE_RATES')
    expect(readFileSync('packages/jobs/src/cli.ts', 'utf8'))
      .toContain('baseRates: POINT_IN_TIME_BASE_RATES')
  })

  it('carries its leak caveat in the migration that defines it', () => {
    const sql = readFileSync('packages/db/migrations/011_base_rates_full_surface.sql', 'utf8')
    expect(sql).toMatch(/BACKTEST must never read it/)
    expect(sql).toMatch(/BACK-004/)
  })
})

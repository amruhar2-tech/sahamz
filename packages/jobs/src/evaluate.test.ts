import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { formatEvaluation, type EvaluateSummary } from './evaluate.js'

/**
 * BACK-003. There is no test database, so what is testable here is the pure reporting and
 * the SHAPE OF THE SOURCE. The scoring itself — which column answers which question, and
 * the refusal to score an unclosed window — is `packages/core/src/evaluation.test.ts`.
 *
 * The properties below are the ones a reader would otherwise re-verify by eye:
 * append-only means no upsert, "after the horizon closes" means no clock, and the flag
 * mapping is not restated in SQL.
 */

const source = readFileSync('packages/jobs/src/evaluate.ts', 'utf8')
const code = source.replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

describe('append-only is the shape of the job, not a rule it follows', () => {
  it('selects only predictions that have no outcome row yet', () => {
    expect(code).toMatch(/NOT EXISTS \(SELECT 1 FROM prediction_outcomes po WHERE po\.prediction_id = p\.id\)/)
  })

  it('has no upsert and no conflict handling — re-running is a no-op, not a swallow', () => {
    expect(code).toContain('INSERT INTO prediction_outcomes')
    expect(code).not.toMatch(/ON CONFLICT/i)
    expect(code).not.toMatch(/UPDATE prediction_outcomes|DELETE FROM prediction_outcomes/i)
  })

  it('rehearses on the real path — one word apart from storing', () => {
    expect(code).toContain("await raw.query(commit ? 'COMMIT' : 'ROLLBACK')")
    const insert = code.slice(code.indexOf('async function insertOutcomes'))
    expect(insert.match(/raw\.query\('ROLLBACK'\)/g)).toHaveLength(1)
    expect(insert).not.toMatch(/raw\.query\('COMMIT'\)/)
  })
})

describe('"only after the horizon closes" is the join, not a date comparison', () => {
  it('joins outcomes, whose rows exist only where the horizon is realised', () => {
    expect(code).toMatch(/JOIN outcomes o\s*\n\s*ON o\.stock_id = p\.stock_id AND o\.date = p\.prediction_date AND o\.horizon = p\.horizon/)
  })

  it('reads no clock — there is no "today" for a prediction to be compared against', () => {
    expect(code).not.toMatch(/\bDate\.now\s*\(|\bnew\s+Date\s*\(|CURRENT_DATE|\bnow\(\)/)
  })

  it('stores the date the horizon closed, taken from the stored column', () => {
    expect(code).toContain(`to_char(o.end_date,'YYYY-MM-DD') AS "endDate"`)
    expect(code).toContain('evaluation_date')
  })
})

describe('the flag mapping is not restated in SQL (METHODOLOGY.md §5.1)', () => {
  it('selects the nine flags through the shared column list', () => {
    expect(code).toContain('SELECT_OUTCOME_FLAGS')
    expect(code).not.toContain('o.touch_up5')
  })

  it('chooses no column itself — the whole row goes to core intact', () => {
    expect(code).toContain('flags: row')
    // No CASE expression, and no metric/target branching outside `evaluatePrediction`.
    expect(code).not.toMatch(/CASE\s+WHEN/i)
    expect(code).not.toMatch(/metric === 'touch'/)
  })

  it('takes the split-adjusted return, matching the flags it is stored beside', () => {
    expect(code).toContain('o.fwd_return_sa::float8')
    expect(code).not.toContain('fwd_return_ta')
  })
})

describe('formatEvaluation reports what it found', () => {
  const summary: EvaluateSummary = {
    mode: 'dry-run', evaluated: 423_657, written: 0,
    targetReached: 190_000, correct: 220_000,
    pending: 0, alreadyEvaluated: 0,
  }

  it('shows how many are still waiting rather than treating them as failures', () => {
    const text = formatEvaluation({ ...summary, pending: 48 })
    expect(text).toContain('still waiting for the horizon to close 48')
  })

  it('says a rehearsal kept nothing', () => {
    expect(formatEvaluation({ ...summary, mode: 'rehearse', written: 423_657 }))
      .toContain('accepted then rolled back 423657')
  })

  it('prints accuracy WITH the reason it is not the scoreboard', () => {
    // METHODOLOGY.md §10: calibration is the primary metric. An accuracy figure printed
    // bare is the number a reader would quote, so it never appears bare.
    const text = formatEvaluation(summary)
    expect(text).toContain('correct')
    expect(text).toContain('CALIBRATION, not accuracy')
  })

  it('does not divide by zero when there was nothing to evaluate', () => {
    const text = formatEvaluation({ ...summary, evaluated: 0, targetReached: 0, correct: 0 })
    expect(text).not.toContain('NaN')
  })
})

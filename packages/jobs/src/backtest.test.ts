import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { FEATURE_KEYS, MODEL_VERSION } from '@sahamz/core'
import { formatBacktest, type BacktestSummary } from './backtest.js'
import { SELECT_FEATURES, SELECT_OUTCOME_FLAGS, rowToCandidate, type CandidateRow } from './candidates.js'

/**
 * BACK-001. There is no test database in this repository, so what can be tested here is
 * the pure part and the SHAPE OF THE SOURCE — and for this file the shape is most of the
 * risk. A walk-forward harness does not fail loudly when it leaks; it just returns better
 * numbers. The properties below are the ones a reader would otherwise have to re-verify
 * by eye every time the file is edited:
 *
 *   - the harness contains no candidate filter, correct or otherwise
 *   - it does not read `base_rates`, and cannot store without an injected base rate
 *   - it and the live path go through the same analysis function
 *   - it reads no clock and consumes no randomness
 *
 * The math these guard is tested in `packages/core/src/analysis.test.ts` and
 * `walkforward.test.ts`, against clustered fixtures where `n` and `n_eff` differ.
 */

const source = (file: string): string => readFileSync(`packages/jobs/src/${file}`, 'utf8')
const BACKTEST = source('backtest.ts')
const ANALOGUES = source('analogues.ts')

/** Source with comments stripped, so prose describing a rule is not read as breaking it. */
const code = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')

describe('the harness carries no candidate filter (METHODOLOGY.md §4)', () => {
  it('has no end_date predicate — condition 4 lives in findAnalogues alone', () => {
    // The live path pre-filters `o.end_date < $4` for speed and documents it as an
    // optimisation. This one does not filter at all, so there is no second copy of the
    // predicate to write correctly — which is the leak `plans/current-plan.md` names.
    expect(code(BACKTEST)).not.toMatch(/end_date\s*[<>=]/)
    expect(code(ANALOGUES)).toMatch(/end_date\s*</)
  })

  it('has no bar_index predicate — condition 2 lives in findAnalogues alone', () => {
    expect(code(BACKTEST)).not.toMatch(/bar_index\s*[<>]=?/)
  })

  it('loads with no WHERE clause beyond the stock, the version and the horizon', () => {
    // BOTH queries — the pool and the eligible dates. Counted rather than matched: the
    // two have the identical clause, so a `toMatch` on the file is satisfied by either
    // one of them and would pass with a filter bolted onto the other. Found by planting
    // exactly that mutation (M4 under BACK-002 in TASKS.md).
    const where = /WHERE f\.stock_id = \$1 AND f\.feature_version = \$2\s*\n\s*ORDER BY/g
    expect(BACKTEST.match(where)).toHaveLength(2)
  })

  it('applies the schedule in core, not in SQL', () => {
    expect(code(BACKTEST)).toContain('walkForwardSchedule')
    expect(code(BACKTEST)).not.toMatch(/%\s*\$?\d*\s*=\s*0/)
  })
})

describe('the harness and the live path take the same analysis path (ARCHITECTURE.md §2)', () => {
  it('both call analyseQuery', () => {
    expect(code(BACKTEST)).toContain('analyseQuery(')
    expect(code(ANALOGUES)).toContain('analyseQuery(')
  })

  it('neither re-sequences the search, the join and the frequency surface itself', () => {
    for (const text of [code(BACKTEST), code(ANALOGUES)]) {
      expect(text).not.toContain('findAnalogues(')
      expect(text).not.toContain('outcomeFrequencies(')
    }
  })

  it('shares the column mapping rather than spelling the flags twice', () => {
    for (const text of [code(BACKTEST), code(ANALOGUES)]) {
      expect(text).toContain('SELECT_OUTCOME_FLAGS')
      expect(text).toContain('SELECT_FEATURES')
    }
    // `o.` scopes this to the outcomes columns: `analogues.ts` still spells the
    // base_rates view's own column list, which is a different mapping and its alone.
    expect(code(BACKTEST)).not.toContain('o.touch_up5')
    expect(code(ANALOGUES)).not.toContain('o.touch_up5')
  })
})

describe('the harness is deterministic by construction (METHODOLOGY.md §9)', () => {
  it('reads no clock — timestamps are database defaults', () => {
    expect(code(BACKTEST)).not.toMatch(/\bDate\.now\s*\(/)
    expect(code(BACKTEST)).not.toMatch(/\bnew\s+Date\s*\(/)
    expect(BACKTEST).toContain('now()')
  })

  it('consumes no randomness — the seed is recorded for BACK-006, not used here', () => {
    expect(code(BACKTEST)).not.toMatch(/Math\.random/)
    expect(code(BACKTEST)).toContain('seed')
  })

  it('records the model, feature and dataset versions on the run and on every row', () => {
    expect(BACKTEST).toContain('MODEL_VERSION')
    expect(BACKTEST).toContain('FEATURE_VERSION')
    expect(BACKTEST).toContain('dataset_version')
    expect(MODEL_VERSION).toBe('model-v1')
  })

  it('reads dataset_version from the data, so a run cannot claim a snapshot it missed', () => {
    expect(BACKTEST).toMatch(/FROM ingestion_runs[\s\S]*?status = 'COMPLETED'/)
  })
})

describe('storing requires an injected base rate (BACK-004 owns the implementation)', () => {
  it('ships no BaseRateSource — only the interface', () => {
    expect(code(BACKTEST)).toContain('export interface BaseRateSource')
    // A class or object literal implementing it would be the implementation BACK-004
    // owns, and the only two ways to write one today are a leak or an invented number.
    expect(code(BACKTEST)).not.toMatch(/implements\s+BaseRateSource|:\s*BaseRateSource\s*=/)
  })

  it('makes "store without a base rate" unrepresentable rather than checked at runtime', () => {
    expect(BACKTEST).toMatch(/mode: 'store';\s*readonly baseRates: BaseRateSource/)
  })

  it('appends only — no ON CONFLICT, no UPDATE, no DELETE on predictions', () => {
    const insert = code(BACKTEST)
    expect(insert).toContain('INSERT INTO predictions')
    expect(insert).not.toMatch(/ON CONFLICT/i)
    expect(insert).not.toMatch(/UPDATE predictions|DELETE FROM predictions/i)
  })
})

describe('the shared column mapping (candidates.ts)', () => {
  it('selects all ten features under the keys the distance metric indexes by', () => {
    for (const key of FEATURE_KEYS) expect(SELECT_FEATURES).toContain(`AS "${key}"`)
    expect(SELECT_FEATURES.split(',')).toHaveLength(FEATURE_KEYS.length)
  })

  it('aliases each of the nine outcome flags to its own name and no other', () => {
    // A single transposed alias here — `o.touch_dn5 AS "touchDn10"` — would answer one
    // question with another's column, silently, for every prediction ever made.
    const pairs = SELECT_OUTCOME_FLAGS.split(', ').map((s) => s.split(' AS '))
    expect(pairs).toHaveLength(9)
    for (const [column, alias] of pairs) {
      const camel = column!.replace('o.', '').replace(/_(\w)/g, (_, c: string) => c.toUpperCase())
      expect(alias).toBe(`"${camel}"`)
    }
  })

  it('attaches the outcome row to its own candidate and reads end_date as stored', () => {
    const row = {
      date: '2020-03-16', barIndex: '1234', endDate: '2020-04-28',
      touchUp5: true, touchUp10: false, touchDn5: true, touchDn10: false,
      endUp0: true, endUp5: false, endUp10: false, endDn5: false, endDn10: false,
      fMomentum: 0.4, fTrendMid: 0.5, fTrendLong: 0.6, fTrendStruct: 0.7, fRetShort: 0.8,
      fRetMid: 0.9, fVolume: 0.1, fVolatility: 0.2, fPos52w: 0.3, fBbPos: 0.45,
    } as unknown as CandidateRow
    const candidate = rowToCandidate(row)
    expect(candidate.endDate).toBe('2020-04-28')
    expect(candidate.barIndex).toBe(1234)
    expect(candidate.outcome.touchUp5).toBe(true)
    expect(candidate.outcome.endUp5).toBe(false)
    expect(candidate.features).toEqual({
      fMomentum: 0.4, fTrendMid: 0.5, fTrendLong: 0.6, fTrendStruct: 0.7, fRetShort: 0.8,
      fRetMid: 0.9, fVolume: 0.1, fVolatility: 0.2, fPos52w: 0.3, fBbPos: 0.45,
    })
  })
})

describe('formatBacktest reports the numbers whatever they say', () => {
  const summary: BacktestSummary = {
    runId: null, mode: 'dry-run',
    modelVersion: 'model-v1', featureVersion: 'features-v1', datasetVersion: 'ingest-2026-09-08-full',
    tickers: ['AMD', 'NVDA'], horizons: [7, 30],
    predictionDates: 400, searches: 800,
    byEvidence: { STRONG: 100, LIMITED: 300, INSUFFICIENT: 400 },
    totalN: 60_000, totalNEff: 4_000,
    storedRows: 0, publishableRows: 3_600,
    digest: 'abc123',
  }

  it('shows the suppression rate rather than only the published counts', () => {
    const text = formatBacktest(summary)
    expect(text).toContain('INSUFF.')
    expect(text).toContain(' 50.0%')
  })

  it('reports n against n_eff — the gap is the correction the product is built on', () => {
    expect(formatBacktest(summary)).toContain('n/n_eff 15.0x')
  })

  it('prints the digest, so two runs can be compared without a database', () => {
    expect(formatBacktest(summary)).toContain('digest abc123')
  })

  it('says a dry run stored nothing', () => {
    expect(formatBacktest(summary)).toContain('stored 0')
  })
})

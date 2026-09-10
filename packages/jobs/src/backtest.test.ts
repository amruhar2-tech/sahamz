import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { FEATURE_KEYS, MODEL_VERSION } from '@sahamz/core'
import { formatBacktest, guarded, type BacktestSummary } from './backtest.js'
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
/**
 * The live path. It moved to `@sahamz/db` in `API-004` so the CLI and the HTTP API run
 * the same one — `packages/jobs/src/analogues.ts` is now CLI formatting only. The
 * comparisons below are between the harness and the live path, so they must follow it.
 */
const ANALOGUES = readFileSync('packages/db/src/analysis-query.ts', 'utf8')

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

describe('the base rate is point-in-time and cannot be anything else (BACK-004)', () => {
  it('requires a source in every mode, not only when storing', () => {
    // It was optional-by-union while BACK-001 had no honest implementation. Now that one
    // exists and costs nothing, ADR-012's rule that a probability never travels without
    // its base rate has no mode-shaped exception left.
    expect(code(BACKTEST)).toMatch(/readonly baseRates: BaseRateSource/)
    expect(code(BACKTEST)).not.toMatch(/baseRates\?:/)
  })

  it('hands a source the pool and nothing else — no client, no stock id, no Promise', () => {
    // The strongest form of "never queries base_rates": a source that is given no
    // connection cannot query anything at all.
    expect(code(BACKTEST)).toMatch(
      /baseRatesFor\(\s*candidates: readonly EvidenceCandidate\[\], queryDate: string, horizon: number,\s*\): BaseRates/)
    expect(code(BACKTEST)).not.toMatch(/baseRatesFor[\s\S]{0,200}(pg\.|Pool|Client|stockId)/)
  })

  it('ships exactly one source, and it is the point-in-time one', () => {
    const implementations = code(BACKTEST).match(/:\s*BaseRateSource\s*=/g) ?? []
    expect(implementations).toHaveLength(1)
    expect(code(BACKTEST)).toContain('pointInTimeBaseRates(candidates, queryDate)')
  })

  it('measures it over the SAME pool the search was given, not a re-loaded one', () => {
    // One `candidates` array reaches both `analyseQuery` and the base rate. Two loads
    // could disagree, and the difference would land in `edge` looking like a finding.
    expect(code(BACKTEST)).toMatch(/analyseQuery\(query, candidates, entry\.date, horizon\)/)
    expect(code(BACKTEST)).toMatch(/baseRatesFor\(candidates, entry\.date, horizon\)/)
  })

  it('reports the edge unconditionally — ADR-012 forbids hiding it', () => {
    expect(code(BACKTEST)).toContain('mean edge')
    expect(code(BACKTEST)).toContain('edgeNegative')
    // No branch that prints it only when it is positive.
    expect(code(BACKTEST)).not.toMatch(/edgeSum\s*[><]\s*0\s*\?/)
  })

  it('rehearses on the real path — one word apart from storing', () => {
    // The value of a rehearsal is that it is not a simulation. If the two modes diverged
    // anywhere above the transaction boundary it would stop being evidence about the
    // store run, so the difference must be exactly COMMIT versus ROLLBACK.
    expect(code(BACKTEST)).toContain("await client.query(commit ? 'COMMIT' : 'ROLLBACK')")
    expect(code(BACKTEST)).toMatch(/const writes = request\.mode !== 'dry-run'/)
    // and a rehearsal leaves no run row behind either
    expect(code(BACKTEST)).toMatch(/rehearse'\) \{[\s\S]{0,400}DELETE FROM backtest_runs/)
  })

  it('never commits under rehearse, and never rolls back a successful store', () => {
    const insert = code(BACKTEST).slice(code(BACKTEST).indexOf('async function insertPredictions'))
    // Exactly two COMMIT/ROLLBACK sites: the ternary, and the catch that unwinds a failure.
    expect(insert.match(/client\.query\('ROLLBACK'\)/g)).toHaveLength(1)
    expect(insert).not.toMatch(/client\.query\('COMMIT'\)/)
  })

  it('appends only — no ON CONFLICT, no UPDATE, no DELETE on predictions', () => {
    const insert = code(BACKTEST)
    expect(insert).toContain('INSERT INTO predictions')
    expect(insert).not.toMatch(/ON CONFLICT/i)
    expect(insert).not.toMatch(/UPDATE predictions|DELETE FROM predictions/i)
    // The rehearsal's cleanup deletes a `backtest_runs` row, never a prediction.
    expect(insert).not.toMatch(/DELETE FROM (?!backtest_runs)/i)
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

describe('a run cannot query base_rates, enforced while it runs (BACK-004)', () => {
  const spy = (): { calls: string[]; query: (t: string) => Promise<{ rows: never[]; rowCount: number; command: string; oid: number; fields: never[] }> } => {
    const calls: string[] = []
    return {
      calls,
      query: (text: string) => {
        calls.push(text)
        return Promise.resolve({ rows: [], rowCount: 0, command: '', oid: 0, fields: [] })
      },
    }
  }

  it('passes an ordinary query straight through', async () => {
    const client = spy()
    await guarded(client).query('SELECT id FROM stocks WHERE active')
    expect(client.calls).toEqual(['SELECT id FROM stocks WHERE active'])
  })

  it.each([
    ['a select', 'SELECT * FROM base_rates WHERE stock_id = $1'],
    ['a join', 'SELECT p.* FROM predictions p JOIN base_rates b ON b.stock_id = p.stock_id'],
    ['a subquery', 'SELECT (SELECT base_end_up0 FROM base_rates LIMIT 1) AS r'],
    ['a refresh', 'REFRESH MATERIALIZED VIEW CONCURRENTLY base_rates'],
    ['odd casing', 'select * from BASE_RATES'],
  ])('refuses %s, and never reaches the database', async (_label, sql) => {
    const client = spy()
    await expect(guarded(client).query(sql)).rejects.toThrow(/queried `base_rates`/)
    // Refused, not merely reported: the statement was never issued.
    expect(client.calls).toEqual([])
  })

  it('says why, and what to use instead', async () => {
    const client = spy()
    await expect(guarded(client).query('SELECT * FROM base_rates')).rejects
      .toThrow(/already knows the future[\s\S]*pointInTimeBaseRates/)
  })

  it('guards the transaction client too, not only the pool', () => {
    // `insertPredictions` opens its own connection; an unguarded one would be a way past.
    expect(code(BACKTEST)).toContain('const client = guarded(raw)')
    // And nothing inside the run reaches for the raw pool instead.
    const body = code(BACKTEST).slice(code(BACKTEST).indexOf('export async function runBacktest'))
    expect(body.split('insertPredictions')[0]).not.toMatch(/\bpool\.query\(/)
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
    edgeSum: -36, edgeNegative: 2_412,
    baseRateSource: 'point-in-time/eligible-pool',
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

  it('prints a NEGATIVE mean edge with its sign, and the share that are negative', () => {
    // ADR-012: allowed to be bad, not allowed to be hidden. -36 over 3,600 cells is
    // -1.00pp, and it must appear exactly like that rather than as an absolute value.
    const text = formatBacktest(summary)
    expect(text).toContain('mean edge -1.00pp')
    expect(text).toContain('negative 2412/3600')
    expect(text).toContain('point-in-time/eligible-pool')
  })

  it('prints a positive mean edge with an explicit +, so the sign is never ambiguous', () => {
    expect(formatBacktest({ ...summary, edgeSum: 72, edgeNegative: 100 }))
      .toContain('mean edge +2.00pp')
  })

  it('says there is nothing to average rather than printing 0pp', () => {
    // A run that published nothing has no edge. Printing "0.00pp" would read as "no
    // edge was found", which is a different and much stronger claim.
    const text = formatBacktest({ ...summary, publishableRows: 0, edgeSum: 0, edgeNegative: 0 })
    expect(text).toContain('nothing to average')
    expect(text).not.toContain('0.00pp')
  })
})

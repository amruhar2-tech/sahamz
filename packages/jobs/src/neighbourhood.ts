import type pg from 'pg'
import {
  analyseQuery, assertUsableNeighbourhood, brierScore, calibrationBins, evidenceLevel,
  expectedCalibrationError, NEIGHBOURHOOD_CANDIDATES, outcomeFlagFor, pointInTimeBaseRates,
  publishAnalysis, walkForwardSchedule,
  type EvidenceCandidate, type PredictionMetric,
  type ScoredPrediction,
} from '@sahamz/core'
import { FEATURE_VERSION } from './compute.js'
import { SELECT_FEATURES, SELECT_OUTCOME_FLAGS, rowToCandidate, type CandidateRow } from './candidates.js'
import { SPLIT_DATE } from './weights.js'

/**
 * Neighbourhood tightness validation (BACK-009). **PRE-REGISTERED — the grid is in
 * `packages/core/src/neighbourhood.ts` and the decision rule is `decideNeighbourhood`
 * below. Both were written and committed BEFORE the harness was ever run.**
 *
 * The hypothesis, from the diagnostic in the core module: Phase 5's null result may be a
 * property of the CONFIGURATION rather than of the market. 72.1% of predictions take the
 * maximum 250 neighbours and reach down to a mean similarity of 0.828, which is a loose
 * neighbourhood; a loose enough neighbourhood reproduces the unconditional distribution
 * by construction.
 *
 * HOW THIS DIFFERS FROM `BACK-007`, AND WHY IT HAD TO. Weights barely moved `n_eff`, so
 * every candidate published nearly the same predictions and a common-set intersection was
 * the fair comparison. `k` moves `n_eff` by design — that is the whole hypothesis — so an
 * intersection would collapse to whatever the tightest configuration publishes, and the
 * comparison would be decided by the smallest candidate. Instead **each candidate is
 * compared to `v1` on the candidate's OWN published set, with `v1` re-scored on exactly
 * that set.** The comparison stays paired and fair, and coverage is reported separately
 * rather than being smuggled into the score.
 *
 * WHAT THAT PAIRING CANNOT HIDE, STATED PLAINLY: a configuration publishing 5% of dates
 * may beat `v1` on those 5% and still be a narrower product rather than a better one.
 * That is what condition (d) of the decision rule is for, and why coverage is printed
 * before the scores.
 */

export interface NeighbourhoodRequest {
  readonly tickers?: readonly string[]
  readonly horizons?: readonly number[]
  readonly splitDate?: string
  readonly log?: (message: string) => void
}

export interface NeighbourhoodScore {
  readonly n: number
  readonly brier: number
  readonly ece: number
  /** Brier of the point-in-time base rate on the SAME cells. The bar (`§10`). */
  readonly baseRateBrier: number
  /** `1 − brier / baseRateBrier`. Positive means the conditioning helped. */
  readonly skill: number | null
  /** `v1` re-scored on this candidate's own published set — the paired comparison. */
  readonly v1BrierHere: number
  readonly v1EceHere: number
}

export interface NeighbourhoodResult {
  readonly name: string
  readonly rationale: string
  readonly k: number
  readonly minSimilarity: number
  readonly fit: NeighbourhoodScore
  readonly test: NeighbourhoodScore
  /** Cells published, as a share of what `v1` published over the same dates. */
  readonly coverageVsV1: number
}

export interface NeighbourhoodSummary {
  readonly splitDate: string
  readonly tickers: readonly string[]
  readonly horizons: readonly number[]
  readonly results: readonly NeighbourhoodResult[]
}

/**
 * THE DECISION RULE, fixed before the result was known.
 *
 * A configuration replaces `k = 250, floor = 0.80` only if, on the TEST period:
 *
 *   (a) it beats `v1` on Brier, paired on its own published set, **and**
 *   (b) it beats `v1` on ECE on that same set — `METHODOLOGY.md §3.2` and §10 make
 *       calibration the criterion, and a Brier win alone is not one, **and**
 *   (c) **its skill against the point-in-time base rate is POSITIVE.** This is the real
 *       bar and it is much stricter than `BACK-007`'s. §10: "beating the base rate is the
 *       bar." A configuration that improves on `v1` while still losing to the base rate
 *       has not given the product a claim — it has lost by less, **and**
 *   (d) it still publishes at least `MIN_COVERAGE` of what `v1` publishes. Otherwise the
 *       product has been narrowed rather than improved, and the honest description is
 *       "we can say something about far fewer days", not "we got better".
 *
 * Failing any of the four is a negative result, published in an ADR and kept. **One pass:
 * a second grid chosen after seeing these numbers would be the search this is not.**
 */
export const MIN_COVERAGE = 0.5

export interface NeighbourhoodVerdict {
  readonly fitWinner: string
  readonly beatsV1OnTestBrier: boolean
  readonly beatsV1OnTestEce: boolean
  readonly positiveSkillVsBaseRate: boolean
  readonly keepsCoverage: boolean
  readonly adopts: boolean
  readonly reason: string
}

export function decideNeighbourhood(summary: NeighbourhoodSummary): NeighbourhoodVerdict {
  const v1 = summary.results[0]!
  const refuse = (reason: string): NeighbourhoodVerdict => ({
    fitWinner: 'none', beatsV1OnTestBrier: false, beatsV1OnTestEce: false,
    positiveSkillVsBaseRate: false, keepsCoverage: false, adopts: false, reason,
  })
  if (summary.results.some((r) => Number.isNaN(r.fit.brier) || r.fit.n === 0)) {
    return refuse('the fit period scored no predictions for some candidate — nothing to choose on')
  }
  if (summary.results.some((r) => Number.isNaN(r.test.brier) || r.test.n === 0)) {
    return refuse('the test period scored no predictions for some candidate — nothing to validate')
  }

  const winner = [...summary.results].sort((a, b) => a.fit.brier - b.fit.brier)[0]!
  if (winner.name === v1.name) {
    return { ...refuse('the shipped configuration won the fit period — there is nothing to adopt'),
      fitWinner: v1.name }
  }

  const beatsV1OnTestBrier = winner.test.brier < winner.test.v1BrierHere
  const beatsV1OnTestEce = winner.test.ece < winner.test.v1EceHere
  const positiveSkillVsBaseRate = (winner.test.skill ?? -1) > 0
  const keepsCoverage = winner.coverageVsV1 >= MIN_COVERAGE
  const adopts = beatsV1OnTestBrier && beatsV1OnTestEce
    && positiveSkillVsBaseRate && keepsCoverage

  return {
    fitWinner: winner.name, beatsV1OnTestBrier, beatsV1OnTestEce,
    positiveSkillVsBaseRate, keepsCoverage, adopts,
    reason: adopts
      ? `${winner.name} beat the shipped configuration out of sample on Brier and ECE, `
        + 'has POSITIVE skill against the base rate, and kept its coverage'
      : !beatsV1OnTestBrier ? `${winner.name} won on fit and did NOT beat v1 on test Brier`
      : !beatsV1OnTestEce ? `${winner.name} beat v1 on test Brier but not on ECE`
      : !positiveSkillVsBaseRate
        ? `${winner.name} beat v1 but its skill against the base rate is still `
          + `${((winner.test.skill ?? 0) * 100).toFixed(2)}% — it loses by less, which is not a claim`
      : `${winner.name} publishes only ${(winner.coverageVsV1 * 100).toFixed(1)}% of what v1 does `
        + `(floor ${(MIN_COVERAGE * 100).toFixed(0)}%) — a narrower product, not a better one`,
  }
}

/**
 * One read, retried on a dropped connection.
 *
 * IO ONLY — it changes nothing about the grid, the rule or any computation, so it is not
 * a change to the pre-registration. A full pass is roughly half an hour of compute over
 * 48 ticker-horizons, and losing all of it to a reaped socket at number 46 is a cost
 * worth ten lines. `pg.Pool` hands out a fresh connection on the next call, so a retry is
 * enough; `keepAlive` on the pool (see `cli.ts`) is the actual fix.
 */
async function loadPool(
  pool: pg.Pool, params: readonly unknown[], log: (m: string) => void,
): Promise<CandidateRow[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      const { rows } = await pool.query<CandidateRow>(POOL_SQL, params as unknown[])
      return rows
    } catch (error) {
      if (attempt >= 3) throw error
      log(`    connection lost (${(error as Error).message}) — retry ${attempt} of 2`)
    }
  }
}

const POOL_SQL = `
  SELECT to_char(f.date,'YYYY-MM-DD') AS date, f.bar_index AS "barIndex",
         to_char(o.end_date,'YYYY-MM-DD') AS "endDate",
         ${SELECT_OUTCOME_FLAGS}, ${SELECT_FEATURES}
    FROM features f
    JOIN outcomes o ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $3
   WHERE f.stock_id = $1 AND f.feature_version = $2
   ORDER BY f.bar_index`

interface Cell extends ScoredPrediction { readonly key: string; readonly baseRate: number }

export async function validateNeighbourhood(
  pool: pg.Pool, request: NeighbourhoodRequest = {},
): Promise<NeighbourhoodSummary> {
  const log = request.log ?? (() => {})
  const splitDate = request.splitDate ?? SPLIT_DATE
  const horizons = [...(request.horizons ?? [7, 14, 30, 60])].sort((a, b) => a - b)
  for (const candidate of NEIGHBOURHOOD_CANDIDATES) assertUsableNeighbourhood(candidate)

  const { rows: stocks } = await pool.query<{ id: number; ticker: string }>(
    `SELECT id, ticker FROM stocks WHERE active AND status = 'OK' ORDER BY ticker`)
  const selected = request.tickers
    ? stocks.filter((s) => request.tickers!.includes(s.ticker))
    : stocks

  const cells = new Map<string, { fit: Cell[]; test: Cell[] }>()
  for (const c of NEIGHBOURHOOD_CANDIDATES) cells.set(c.name, { fit: [], test: [] })

  for (const stock of selected) {
    for (const horizon of horizons) {
      const rows = await loadPool(pool, [stock.id, FEATURE_VERSION, horizon], log)
      const candidates: EvidenceCandidate[] = rows.map(rowToCandidate)
      const byDate = new Map(candidates.map((c) => [c.date, c]))
      const schedule = walkForwardSchedule(
        candidates.map((c) => ({ date: c.date, barIndex: c.barIndex })))

      for (const entry of schedule) {
        const own = byDate.get(entry.date)
        if (!own) continue
        const period = entry.date < splitDate ? 'fit' : 'test'
        // Configuration-independent, so computed once and shared by all five.
        const baseRates = pointInTimeBaseRates(candidates, entry.date)

        for (const candidate of NEIGHBOURHOOD_CANDIDATES) {
          const analysis = analyseQuery(own.features, candidates, entry.date, horizon,
            { k: candidate.k, minSimilarity: candidate.minSimilarity })
          if (evidenceLevel(analysis.frequencies.nEff) === 'INSUFFICIENT') continue
          const payload = publishAnalysis(analysis.frequencies, baseRates)
          if (payload.evidence === 'INSUFFICIENT') continue

          for (const cell of [...payload.touch, ...payload.endAbove]) {
            cells.get(candidate.name)![period].push({
              key: `${stock.ticker}|${entry.date}|${horizon}|${cell.metric}|${cell.target}`,
              probability: cell.probability,
              baseRate: cell.baseRate,
              targetReached: own.outcome[outcomeFlagFor(cell.metric as PredictionMetric, cell.target)],
            })
          }
        }
      }
      log(`  ${stock.ticker.padEnd(6)} H=${String(horizon).padStart(2)}  ${schedule.length} dates`)
    }
  }

  const v1Name = NEIGHBOURHOOD_CANDIDATES[0]!.name
  const v1Cells = cells.get(v1Name)!
  const v1By = (period: 'fit' | 'test'): Map<string, Cell> =>
    new Map(v1Cells[period].map((c) => [c.key, c]))
  const v1Fit = v1By('fit'), v1Test = v1By('test')

  /** Paired on the candidate's OWN published set: v1 is re-scored on exactly those keys. */
  const score = (own: readonly Cell[], v1Lookup: Map<string, Cell>): NeighbourhoodScore => {
    const paired = own.filter((c) => v1Lookup.has(c.key))
    if (paired.length === 0) {
      return { n: 0, brier: Number.NaN, ece: Number.NaN, baseRateBrier: Number.NaN,
        skill: null, v1BrierHere: Number.NaN, v1EceHere: Number.NaN }
    }
    const v1Here = paired.map((c) => v1Lookup.get(c.key)!)
    const base = paired.map((c) => ({ probability: c.baseRate, targetReached: c.targetReached }))
    const brier = brierScore(paired)
    const baseRateBrier = brierScore(base)
    return {
      n: paired.length,
      brier,
      ece: expectedCalibrationError(calibrationBins(paired)),
      baseRateBrier,
      skill: baseRateBrier === 0 ? null : 1 - brier / baseRateBrier,
      v1BrierHere: brierScore(v1Here),
      v1EceHere: expectedCalibrationError(calibrationBins(v1Here)),
    }
  }

  const v1Total = v1Cells.fit.length + v1Cells.test.length
  return {
    splitDate,
    tickers: selected.map((s) => s.ticker),
    horizons,
    results: NEIGHBOURHOOD_CANDIDATES.map((candidate): NeighbourhoodResult => {
      const own = cells.get(candidate.name)!
      return {
        name: candidate.name, rationale: candidate.rationale,
        k: candidate.k, minSimilarity: candidate.minSimilarity,
        fit: score(own.fit, v1Fit),
        test: score(own.test, v1Test),
        coverageVsV1: v1Total === 0 ? 0 : (own.fit.length + own.test.length) / v1Total,
      }
    }),
  }
}

const num = (v: number): string => Number.isNaN(v) ? '     -  ' : v.toFixed(5).padStart(8)

export function formatNeighbourhood(summary: NeighbourhoodSummary): string {
  const verdict = decideNeighbourhood(summary)
  const lines = [
    `neighbourhood validation · fit < ${summary.splitDate} ≤ test · ${summary.tickers.length} tickers` +
    ` · horizons ${summary.horizons.join(',')}`,
    '  each candidate is paired against v1 on ITS OWN published set (see the header)',
    '',
    // Coverage first: a configuration that publishes little is a narrower product, and
    // reading its score before its coverage is how that gets missed.
    // ⚠ Each candidate's Brier is on ITS OWN published set, so the column is NOT
    // comparable down the page — a tighter configuration publishes an easier subset and
    // scores better on it while being worse on the same dates. The paired column beside
    // it is v1 re-scored on exactly that subset, and that is the comparison the verdict
    // uses. Printed together because the first read of the first column is wrong.
    '  candidate            k   floor   coverage   fit Brier  test Brier  v1 SAME set    Δ vs v1   test ECE  v1 ECE here   skill vs base',
  ]
  for (const r of summary.results) {
    const delta = r.test.v1BrierHere - r.test.brier
    lines.push(
      `  ${r.name.padEnd(16)}${String(r.k).padStart(5)}${r.minSimilarity.toFixed(2).padStart(8)}` +
      `${`${(r.coverageVsV1 * 100).toFixed(1)}%`.padStart(11)}` +
      `${num(r.fit.brier)}${num(r.test.brier)}${num(r.test.v1BrierHere)}` +
      `   ${Number.isNaN(delta) ? '   -   ' : `${(delta > 0 ? '+' : '')}${(delta * 1e4).toFixed(2)}e-4`.padStart(11)}` +
      `${num(r.test.ece)}${num(r.test.v1EceHere)}` +
      `   ${r.test.skill === null ? '   -  '
        : `${(r.test.skill >= 0 ? '+' : '')}${(r.test.skill * 100).toFixed(2)}%`.padStart(8)}`)
  }
  lines.push(
    '',
    '  "test Brier" is each candidate on its OWN published set and is NOT comparable down',
    '  the column. "v1 SAME set" is the shipped configuration on that identical subset —',
    '  Δ is the only honest comparison, and it is what the verdict uses.')
  lines.push(
    '',
    `  best on FIT: ${verdict.fitWinner}`,
    `  beats v1 on test Brier: ${verdict.beatsV1OnTestBrier ? 'yes' : 'NO'}` +
    `  ·  on test ECE: ${verdict.beatsV1OnTestEce ? 'yes' : 'NO'}`,
    `  POSITIVE skill vs base rate: ${verdict.positiveSkillVsBaseRate ? 'yes' : 'NO'}` +
    `  ·  keeps ≥${(MIN_COVERAGE * 100).toFixed(0)}% coverage: ${verdict.keepsCoverage ? 'yes' : 'NO'}`,
    '',
    verdict.adopts
      ? `  VERDICT: ADOPT ${verdict.fitWinner} — ${verdict.reason}`
      : `  VERDICT: the shipped configuration STANDS — ${verdict.reason}`,
    '  (One pass. A second grid chosen after seeing these numbers would be a search.)')
  return lines.join('\n')
}

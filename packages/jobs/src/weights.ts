import type pg from 'pg'
import {
  analyseQuery, assertUsableWeights, brierScore, calibrationBins, evidenceLevel,
  expectedCalibrationError, outcomeFlagFor, pointInTimeBaseRates, publishAnalysis,
  walkForwardSchedule, WEIGHT_CANDIDATES,
  type EvidenceCandidate, type PredictionMetric,
  type ScoredPrediction, type WeightCandidate,
} from '@sahamz/core'
import { FEATURE_VERSION } from './compute.js'
import { SELECT_FEATURES, SELECT_OUTCOME_FLAGS, rowToCandidate, type CandidateRow } from './candidates.js'

/**
 * Out-of-sample weight validation (BACK-007). docs/METHODOLOGY.md §3.2, `ADR-008`.
 *
 * > "Non-equal weights ship only if `BACK-007` shows they improve **out-of-sample**
 * > calibration."
 *
 * This task is `OPUS` because its failure mode is finding something that is not there,
 * and it runs immediately after `BACK-006` reported a skill of −5.09% — which is exactly
 * when a search for a better setting is most tempting and least trustworthy. Four guards,
 * all fixed before any number was seen:
 *
 * 1. **THE SPLIT IS BY TIME, NOT AT RANDOM.** Weights are chosen on predictions before
 *    `SPLIT_DATE` and judged on predictions from it onward. A random split would let a
 *    2003 observation inform a 1999 prediction's weights; the only question worth asking
 *    of a forecasting model is whether a choice made at a point in time helped afterwards.
 *
 * 2. **EVERY CANDIDATE IS SCORED ON THE IDENTICAL PREDICTIONS.** This is the trap. Weights
 *    change which analogues are selected, so they change `n_eff`, so they change WHICH
 *    predictions clear the evidence gate (`METHODOLOGY.md §7`). A candidate that
 *    suppresses its hard cases scores better on an easier set while being no better at
 *    anything. So the comparison runs on the set every candidate publishes, and the
 *    per-candidate publication counts are reported beside it so the difference is visible
 *    rather than absorbed.
 *
 * 3. **THE CANDIDATE SET IS PRE-REGISTERED IN `packages/core/src/weights.ts`.** Sixteen
 *    enumerated vectors, not an optimiser. The best of sixteen on held-out data is a
 *    maximum over sixteen comparisons and is treated as one (`§11.4`).
 *
 * 4. **THE DECISION RULE IS WRITTEN DOWN BELOW, BEFORE THE RESULT.** `features-v2` ships
 *    only if it clears every part of it. Anything else is a negative result, which
 *    `ADR-008` says is documented in `DECISIONS.md` and kept.
 *
 * `features-v1` is not edited by any of this. Nothing here writes to the database at all.
 */

/**
 * Weights are chosen on predictions before this date and judged from it onward.
 *
 * Chosen for the shape of the data, not the shape of an answer: it splits the walk into
 * roughly 60% fit and 40% test, and it reads as a question anyone can check — "would
 * weights chosen at the start of 2017 have improved predictions since?" Fixed here so it
 * cannot be nudged once results are in.
 */
export const SPLIT_DATE = '2017-01-01'

export interface WeightsRequest {
  readonly tickers?: readonly string[]
  readonly horizons?: readonly number[]
  readonly splitDate?: string
  readonly log?: (message: string) => void
}

/** One candidate's score over one period, on the common set. */
export interface PeriodScore {
  readonly n: number
  readonly brier: number
  readonly ece: number
}

export interface CandidateResult {
  readonly name: string
  readonly rationale: string
  readonly fit: PeriodScore
  readonly test: PeriodScore
  /** Cells this candidate published, before the common-set intersection. */
  readonly publishedOwn: number
}

export interface WeightsSummary {
  readonly splitDate: string
  readonly tickers: readonly string[]
  readonly horizons: readonly number[]
  /** Predictions every candidate published — the set all scores are computed on. */
  readonly commonFit: number
  readonly commonTest: number
  readonly results: readonly CandidateResult[]
}

/** One evaluated cell: what a candidate said, and what happened. Keyed for intersection. */
interface CellScore extends ScoredPrediction { readonly key: string }

const POOL_SQL = `
  SELECT to_char(f.date,'YYYY-MM-DD') AS date, f.bar_index AS "barIndex",
         to_char(o.end_date,'YYYY-MM-DD') AS "endDate",
         ${SELECT_OUTCOME_FLAGS}, ${SELECT_FEATURES}
    FROM features f
    JOIN outcomes o ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $3
   WHERE f.stock_id = $1 AND f.feature_version = $2
   ORDER BY f.bar_index`

export async function validateWeights(
  pool: pg.Pool, request: WeightsRequest = {},
): Promise<WeightsSummary> {
  const log = request.log ?? (() => {})
  const splitDate = request.splitDate ?? SPLIT_DATE
  const horizons = [...(request.horizons ?? [7, 14, 30, 60])].sort((a, b) => a - b)
  for (const candidate of WEIGHT_CANDIDATES) assertUsableWeights(candidate.weights, candidate.name)

  const { rows: stocks } = await pool.query<{ id: number; ticker: string }>(
    `SELECT id, ticker FROM stocks WHERE active AND status = 'OK' ORDER BY ticker`)
  const selected = request.tickers
    ? stocks.filter((s) => request.tickers!.includes(s.ticker))
    : stocks

  // Per candidate, per period: every cell it published, keyed so the common set is an
  // intersection of keys rather than an assumption that the orders line up.
  const scores = new Map<string, { fit: CellScore[]; test: CellScore[] }>()
  for (const candidate of WEIGHT_CANDIDATES) scores.set(candidate.name, { fit: [], test: [] })

  for (const stock of selected) {
    for (const horizon of horizons) {
      const { rows } = await pool.query<CandidateRow>(POOL_SQL, [stock.id, FEATURE_VERSION, horizon])
      const candidates: EvidenceCandidate[] = rows.map(rowToCandidate)
      const byDate = new Map(candidates.map((c) => [c.date, c]))
      const vectors = new Map(candidates.map((c) => [c.date, c.features]))

      // Prediction dates that also have a REALISED outcome of their own — the pool is
      // features JOIN outcomes, so being in it is exactly that condition (BACK-003).
      const schedule = walkForwardSchedule(
        candidates.map((c) => ({ date: c.date, barIndex: c.barIndex })))

      for (const entry of schedule) {
        const query = vectors.get(entry.date)
        const own = byDate.get(entry.date)
        if (!query || !own) continue
        const period = entry.date < splitDate ? 'fit' : 'test'
        // Weight-independent, so computed once and shared by all sixteen candidates.
        const baseRates = pointInTimeBaseRates(candidates, entry.date)

        for (const candidate of WEIGHT_CANDIDATES) {
          const analysis = analyseQuery(query, candidates, entry.date, horizon,
            { weights: candidate.weights })
          if (evidenceLevel(analysis.frequencies.nEff) === 'INSUFFICIENT') continue
          const payload = publishAnalysis(analysis.frequencies, baseRates)
          if (payload.evidence === 'INSUFFICIENT') continue

          const bucket = scores.get(candidate.name)![period]
          for (const cell of [...payload.touch, ...payload.endAbove]) {
            bucket.push({
              key: `${stock.ticker}|${entry.date}|${horizon}|${cell.metric}|${cell.target}`,
              probability: cell.probability,
              targetReached: own.outcome[outcomeFlagFor(cell.metric as PredictionMetric, cell.target)],
            })
          }
        }
      }
      log(`  ${stock.ticker.padEnd(6)} H=${String(horizon).padStart(2)}` +
          `  ${schedule.length} dates · pool ${candidates.length}`)
    }
  }

  // GUARD 2. The set every candidate published, so no candidate is scored on an easier
  // subset than another. Built by intersecting keys, not by trusting parallel arrays.
  const common = (period: 'fit' | 'test'): Set<string> => {
    let keys: Set<string> | undefined
    for (const candidate of WEIGHT_CANDIDATES) {
      const own = new Set<string>(scores.get(candidate.name)![period].map((c) => c.key))
      if (keys === undefined) { keys = own; continue }
      const previous: Set<string> = keys
      keys = new Set<string>([...previous].filter((k) => own.has(k)))
    }
    return keys ?? new Set<string>()
  }
  const commonFit = common('fit')
  const commonTest = common('test')

  const score = (cells: readonly CellScore[], keys: ReadonlySet<string>): PeriodScore => {
    const subset = cells.filter((c) => keys.has(c.key))
    if (subset.length === 0) return { n: 0, brier: Number.NaN, ece: Number.NaN }
    return {
      n: subset.length,
      brier: brierScore(subset),
      ece: expectedCalibrationError(calibrationBins(subset)),
    }
  }

  return {
    splitDate,
    tickers: selected.map((s) => s.ticker),
    horizons,
    commonFit: commonFit.size,
    commonTest: commonTest.size,
    results: WEIGHT_CANDIDATES.map((candidate: WeightCandidate): CandidateResult => {
      const own = scores.get(candidate.name)!
      return {
        name: candidate.name,
        rationale: candidate.rationale,
        fit: score(own.fit, commonFit),
        test: score(own.test, commonTest),
        publishedOwn: own.fit.length + own.test.length,
      }
    }),
  }
}

/**
 * THE DECISION RULE, written before the result was known.
 *
 * `features-v2` ships only if the candidate that wins on the FIT period ALSO:
 *   (a) beats `v1-equal` on the TEST period on Brier, **and**
 *   (b) beats it on the TEST period on ECE — the criterion §3.2 actually names, and a
 *       win on one but not the other is not an improvement in calibration, and
 *   (c) wins by more than the spread among candidates on test, because the best of
 *       sixteen is a maximum over sixteen comparisons and a small margin is what chance
 *       produces (`METHODOLOGY.md §11.4`).
 *
 * Anything else is a negative result, and `ADR-008` says a negative result is written
 * into `DECISIONS.md` and kept.
 */
export interface WeightVerdict {
  readonly fitWinner: string
  readonly beatsV1OnTestBrier: boolean
  readonly beatsV1OnTestEce: boolean
  readonly marginExceedsSpread: boolean
  readonly shipsV2: boolean
  readonly reason: string
}

export function decide(summary: WeightsSummary): WeightVerdict {
  const v1 = summary.results.find((r) => r.name === 'v1-equal')!
  const others = summary.results.filter((r) => r.name !== 'v1-equal')

  // Found by running one ticker whose history starts after the split: with no fit period
  // every Brier is NaN, and sorting by NaN returns whichever candidate happened to be
  // first. That is a winner chosen at random, presented as a winner. Refuse instead.
  if (summary.commonFit === 0 || summary.results.some((r) => Number.isNaN(r.fit.brier))) {
    return {
      fitWinner: 'none', beatsV1OnTestBrier: false, beatsV1OnTestEce: false,
      marginExceedsSpread: false, shipsV2: false,
      reason: 'the fit period scored no predictions — there is nothing to choose weights on',
    }
  }
  if (summary.commonTest === 0 || summary.results.some((r) => Number.isNaN(r.test.brier))) {
    return {
      fitWinner: 'none', beatsV1OnTestBrier: false, beatsV1OnTestEce: false,
      marginExceedsSpread: false, shipsV2: false,
      reason: 'the test period scored no predictions — there is nothing to validate against',
    }
  }

  const fitWinnerResult = [...summary.results].sort((a, b) => a.fit.brier - b.fit.brier)[0]!
  const fitWinner = fitWinnerResult.name

  if (fitWinner === 'v1-equal') {
    return {
      fitWinner, beatsV1OnTestBrier: false, beatsV1OnTestEce: false,
      marginExceedsSpread: false, shipsV2: false,
      reason: 'equal weights won on the fit period — there is nothing to validate',
    }
  }

  const beatsV1OnTestBrier = fitWinnerResult.test.brier < v1.test.brier
  const beatsV1OnTestEce = fitWinnerResult.test.ece < v1.test.ece

  // The noise scale: how much the REST OF THE FIELD varies on test, excluding both the
  // baseline and the winner itself. Including the winner would be circular — a standout
  // would inflate the very spread its margin has to clear, and could never pass. Fewer
  // than two alternatives is not a field, and the rule refuses rather than guesses.
  const field = others.filter((r) => r.name !== fitWinner).map((r) => r.test.brier)
  const spread = field.length >= 2 ? Math.max(...field) - Math.min(...field) : Infinity
  const margin = v1.test.brier - fitWinnerResult.test.brier
  const marginExceedsSpread = margin > spread

  const shipsV2 = beatsV1OnTestBrier && beatsV1OnTestEce && marginExceedsSpread
  return {
    fitWinner, beatsV1OnTestBrier, beatsV1OnTestEce, marginExceedsSpread, shipsV2,
    reason: shipsV2
      ? `${fitWinner} beat equal weights out of sample on Brier and ECE by more than the spread`
      : !beatsV1OnTestBrier ? `${fitWinner} won on the fit period and did NOT beat equal weights on test`
      : !beatsV1OnTestEce ? `${fitWinner} beat equal weights on test Brier but not on ECE`
      : `${fitWinner}'s test margin (${margin.toExponential(2)}) is within the spread ` +
        `among candidates (${spread.toExponential(2)}) — indistinguishable from chance`,
  }
}

const num = (v: number): string => Number.isNaN(v) ? '     -  ' : v.toFixed(5).padStart(8)

export function formatWeights(summary: WeightsSummary): string {
  const v1 = summary.results.find((r) => r.name === 'v1-equal')!
  const verdict = decide(summary)
  const byFit = [...summary.results].sort((a, b) => a.fit.brier - b.fit.brier)

  const lines = [
    `weight validation · fit < ${summary.splitDate} ≤ test · ${summary.tickers.length} tickers` +
    ` · horizons ${summary.horizons.join(',')}`,
    `  scored on the set EVERY candidate published: ${summary.commonFit} fit · ${summary.commonTest} test cells`,
    '',
    '  candidate              fit Brier   test Brier    test ECE   Δ test Brier vs v1',
  ]
  for (const r of byFit) {
    const delta = v1.test.brier - r.test.brier
    lines.push(
      `  ${r.name.padEnd(22)}${num(r.fit.brier)}${num(r.test.brier)}${num(r.test.ece)}` +
      (r.name === 'v1-equal' ? '        —' :
        `   ${(delta > 0 ? '+' : '')}${(delta * 1e4).toFixed(2)}e-4` +
        (delta > 0 ? ' better' : ' worse')))
  }
  lines.push(
    '',
    `  best on FIT: ${verdict.fitWinner}`,
    `  beats v1 on test Brier: ${verdict.beatsV1OnTestBrier ? 'yes' : 'NO'}` +
    `  ·  on test ECE: ${verdict.beatsV1OnTestEce ? 'yes' : 'NO'}` +
    `  ·  margin exceeds spread: ${verdict.marginExceedsSpread ? 'yes' : 'NO'}`,
    '',
    verdict.shipsV2
      ? `  VERDICT: features-v2 SHIPS — ${verdict.reason}`
      : `  VERDICT: features-v1 STANDS — ${verdict.reason}`,
    '  (ADR-008: a negative result is written into DECISIONS.md and kept.)')
  return lines.join('\n')
}

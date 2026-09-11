import type pg from 'pg'
import {
  benchmarkScores, deriveTradingDays, edgeInterval, scorePredictions, tradingDayIndex,
  EDGE_CI_MIN_CLUSTERS, END_ABOVE_CELLS, TOUCH_CELLS,
  type BenchmarkInput, type Benchmarks, type CalibrationBin, type EdgeIntervalReport,
  type MetricSet, type PredictionMetric,
} from '@sahamz/core'

/**
 * Backtest metrics over a stored run (BACK-005).
 * docs/METHODOLOGY.md §10, docs/DATA_MODEL.md §6.
 *
 * WHAT THIS WRITES AND WHAT IT DOES NOT. `backtest_metrics` has columns for four
 * different tasks and this job fills all of them:
 *
 *   - `accuracy`, `precision_up`, `recall_up`, `brier`, `ece`, `calibration_bins` — here.
 *   - `baseline_*` — `BACK-006`, computed from the SAME rows in the same pass, which is
 *     what makes "all benchmarks on identical prediction dates" structural rather than
 *     checked. There is no second query that could select a different set of dates.
 *   - `scope` `'ticker'` and `'era'` — `BACK-008`, computed here too. `METHODOLOGY.md
 *     §10`: "break results by 3-year era and by ticker. A model that works only in
 *     2020–2021 is a model that learned one bull market." Same rows, same functions,
 *     different partition — so a per-era figure cannot disagree with the pooled one for
 *     any reason except the partition.
 *   - `edge_ci_low` / `edge_ci_high` — `BACK-010`, pre-registered. See below.
 *
 * ⚠ **THE EDGE INTERVAL WAS `NULL` FOR A REASON, AND THE REASON STILL GOVERNS IT.** The
 * mean of the stored per-prediction edges needs no assumption. An interval around it
 * needs one: how many INDEPENDENT observations does a backtest contain? Prediction dates
 * are five trading bars apart (`METHODOLOGY.md §9`) while horizons run to sixty, the nine
 * cells of one date come from one analogue set, and the tickers co-move. Treating
 * 423,657 rows as independent would produce an interval roughly an order of magnitude
 * too narrow — **the `n` versus `n_eff` error this project already caught twice, one
 * level up.** So `BACK-005` left the columns `NULL` and escalated; `ADR-020` settled the
 * unit (the disjoint `H`-bar window within a ticker); and `BACK-010` computes it with a
 * cluster bootstrap whose every constant and reading rule was committed before the first
 * run (`packages/core/src/edgeinterval.ts`). Below `EDGE_CI_MIN_CLUSTERS` blocks the
 * columns stay `NULL` — the gate `METHODOLOGY.md §7` applies to every other claim.
 */

export type MetricsMode = 'dry-run' | 'store'

export interface MetricsRequest {
  readonly runId: number
  readonly mode: MetricsMode
  readonly log?: (message: string) => void
}

/**
 * A 3-year era label, from the prediction year alone (`METHODOLOGY.md §10`).
 *
 * Buckets are `floor(year / 3) * 3` — 1983–1985, 1986–1988, … — so an era is a pure
 * function of the date and never moves. Anchoring to the START or the END of the data
 * instead would re-cut every era each time a year of bars arrives, and two runs would
 * then disagree about what "the 2015 era" means.
 *
 * ⚠ `DATA_MODEL.md §8`'s example `scope_key` is `'2015-2018'`, which spans four years.
 * §10 says three. Implemented as three, inclusive, and flagged for the planner.
 */
export function eraOf(predictionDate: string): string {
  const year = Number(predictionDate.slice(0, 4))
  if (!Number.isInteger(year)) throw new Error(`eraOf: not a date: ${predictionDate}`)
  const start = Math.floor(year / 3) * 3
  return `${start}-${start + 2}`
}

/** One partition of the run, scored. */
export interface MetricsRow {
  readonly scope: 'overall' | 'ticker' | 'era'
  readonly scopeKey: string | null
  /** `null` on the pooled row: every horizon, target and metric together. */
  readonly horizon: number | null
  readonly target: number | null
  readonly metric: PredictionMetric | null
  readonly metrics: MetricSet
  readonly meanEdge: number
  /** BACK-010. `interval` is what `edge_ci_low` / `edge_ci_high` hold. */
  readonly edgeInterval: EdgeIntervalReport
  readonly benchmarks: Benchmarks
}

export interface MetricsSummary {
  readonly runId: number
  readonly mode: MetricsMode
  readonly scored: number
  readonly rowsWritten: number
  /** The pooled row — `METHODOLOGY.md §11.4`'s "calibration across all of them". */
  readonly overall: MetricsRow
  readonly cells: readonly MetricsRow[]
  /** BACK-008: one pooled row per ticker, and one per 3-year era. */
  readonly byTicker: readonly MetricsRow[]
  readonly byEra: readonly MetricsRow[]
}

interface ScoredRow extends BenchmarkInput {
  readonly horizon: number
  readonly target: number
  readonly metric: PredictionMetric
  readonly edge: number
  readonly ticker: string
  readonly predictionDate: string
}

/**
 * `ORDER BY p.id` IS LOAD-BEARING. The seeded random benchmark draws once per prediction
 * in the order it is handed, and floating-point addition is not associative, so the mean
 * return can differ in its last bit under a different order. A stable order is what makes
 * a rerun byte-identical (`METHODOLOGY.md §9`); `benchmarks.test.ts` pins both effects.
 *
 * `fwd_return_ta` is the TOTAL-return series, which `METHODOLOGY.md §1` reserves for
 * return statistics — buy & hold is the only genuine one in this project. Deliberately
 * not `prediction_outcomes.actual_return`, which is split-adjusted so it cannot
 * contradict the path-based flag beside it (`BACK-003`).
 */
const LOAD_SQL = `
  SELECT p.horizon, p.target, p.metric, p.probability, p.edge, p.base_rate AS "baseRate",
         po.target_reached AS "targetReached",
         o.fwd_return_ta::float8 AS "forwardReturnTotal",
         s.ticker, to_char(p.prediction_date,'YYYY-MM-DD') AS "predictionDate"
    FROM predictions p
    JOIN prediction_outcomes po ON po.prediction_id = p.id
    JOIN stocks s ON s.id = p.stock_id
    JOIN outcomes o
      ON o.stock_id = p.stock_id AND o.date = p.prediction_date AND o.horizon = p.horizon
   WHERE p.backtest_run_id = $1
   ORDER BY p.id`

/**
 * The time axis the edge interval blocks on (BACK-010): the union of the bar dates of the
 * run's OWN tickers. Restricted to the run so that a ticker added later — an IDX listing
 * on a different exchange calendar — cannot move this run's blocks; the union (quorum 1)
 * rather than the quorum calendar so that every prediction date is on the axis by
 * construction and none has to be dropped or rounded.
 */
const AXIS_SQL = `
  SELECT s.ticker, array_agg(to_char(b.date,'YYYY-MM-DD') ORDER BY b.date) AS dates
    FROM stocks s JOIN price_bars b ON b.stock_id = s.id
   WHERE s.id IN (SELECT DISTINCT stock_id FROM predictions WHERE backtest_run_id = $1)
   GROUP BY s.ticker ORDER BY s.ticker`

/** Every cell of the surface, from the tables that define it. Not restated here. */
const CELLS: readonly { horizon: number; target: number; metric: PredictionMetric }[] =
  [7, 14, 30, 60].flatMap((horizon) => [
    ...TOUCH_CELLS.map((c) => ({ horizon, target: c.target, metric: 'touch' as const })),
    ...END_ABOVE_CELLS.map((c) => ({ horizon, target: c.target, metric: 'end_above' as const })),
  ])

export async function runMetrics(
  pool: pg.Pool, request: MetricsRequest,
): Promise<MetricsSummary> {
  const log = request.log ?? (() => {})

  // The seed the run recorded, so the random benchmark is reproducible from the stored
  // configuration alone (`METHODOLOGY.md §9`; `BACK-001` put it in `config` for this).
  // The edge bootstrap draws from the same seed, for the same reason.
  const { rows: [run] } = await pool.query<{ seed: number | null }>(
    `SELECT (config->>'seed')::int AS seed FROM backtest_runs WHERE id = $1`, [request.runId])
  if (!run) throw new Error(`runMetrics: no backtest run ${request.runId}`)
  const seed = run.seed ?? 0

  const { rows } = await pool.query<ScoredRow>(LOAD_SQL, [request.runId])
  if (rows.length === 0) {
    // Not "a run with no skill" — a run that has not been evaluated, or does not exist.
    // Scoring nothing and reporting zeroes would be indistinguishable from the first.
    throw new Error(
      `runMetrics: run ${request.runId} has no evaluated predictions. ` +
      `Run \`npm run evaluate -- --store\` first (BACK-003).`)
  }
  log(`  ${rows.length} scored predictions in run ${request.runId}`)

  const { rows: axis } = await pool.query<{ ticker: string; dates: string[] }>(AXIS_SQL, [request.runId])
  const dayOf = tradingDayIndex(deriveTradingDays(axis, 1))
  log(`  edge interval: cluster bootstrap on a ${axis.length}-ticker time axis (BACK-010)`)

  // METHODOLOGY.md §11.4: "Calibration across all of them, not the best cell, is the
  // honest scoreboard." So the pooled row is computed first and reported first.
  const overall = toRow(rows, null, null, null, seed, dayOf)
  const cells = CELLS
    .map((cell) => {
      const subset = rows.filter((r) =>
        r.horizon === cell.horizon && r.target === cell.target && r.metric === cell.metric)
      return subset.length === 0 ? null : toRow(subset, cell.horizon, cell.target, cell.metric, seed, dayOf)
    })
    .filter((row): row is MetricsRow => row !== null)

  // BACK-008. Same rows, same functions, different partition. Pooled per ticker and per
  // era rather than per cell: §10 asks whether the RESULT is stable, and 12 × 36 rows
  // would answer a question nobody asked while making the one it did ask harder to read.
  const partition = (
    scope: 'ticker' | 'era', keyOf: (row: ScoredRow) => string,
  ): MetricsRow[] => {
    const groups = new Map<string, ScoredRow[]>()
    for (const row of rows) {
      const key = keyOf(row)
      const bucket = groups.get(key)
      if (bucket) bucket.push(row); else groups.set(key, [row])
    }
    return [...groups.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, subset]) => ({ ...toRow(subset, null, null, null, seed, dayOf), scope, scopeKey: key }))
  }
  const byTicker = partition('ticker', (r) => r.ticker)
  const byEra = partition('era', (r) => eraOf(r.predictionDate))

  let rowsWritten = 0
  if (request.mode === 'store') {
    const all = [overall, ...cells, ...byTicker, ...byEra]
    // BACK-010, rule R2: an interval narrower than the naive one, or one excluding its
    // own point estimate, is a defect until explained — and a defect is not stored.
    const anomalies = edgeAnomalies(all)
    if (anomalies.length > 0) {
      throw new Error(`runMetrics: refusing to store — ${anomalies.length} edge interval(s) ` +
        `fail BACK-010 rule R2: ${anomalies.map(labelOf).join(', ')}`)
    }
    rowsWritten = await writeMetrics(pool, request.runId, all)
  }
  return {
    runId: request.runId, mode: request.mode, scored: rows.length, rowsWritten,
    overall, cells, byTicker, byEra,
  }
}

function toRow(
  rows: readonly ScoredRow[], horizon: number | null, target: number | null,
  metric: PredictionMetric | null, seed: number, dayOf: (date: string) => number,
): MetricsRow {
  return {
    scope: 'overall', scopeKey: null, horizon, target, metric,
    metrics: scorePredictions(rows),
    meanEdge: rows.reduce((total, r) => total + r.edge, 0) / rows.length,
    // The SAME rows again, so the interval is around exactly the mean stored beside it.
    edgeInterval: edgeInterval(rows.map((r) => ({
      edge: r.edge, horizon: r.horizon, ticker: r.ticker, dayIndex: dayOf(r.predictionDate),
    })), seed),
    // The SAME array. Not a re-query and not a re-filter, so every benchmark scores the
    // identical prediction dates by construction (BACK-006's acceptance).
    benchmarks: benchmarkScores(rows, seed),
  }
}

/** BACK-010 rule R2's two failures, over every row that published an interval. */
export function edgeAnomalies(rows: readonly MetricsRow[]): MetricsRow[] {
  return rows.filter(({ edgeInterval: e }) => e.interval !== null
    && ((e.widthRatio !== null && e.widthRatio < 1) || e.containsMean === false))
}

/**
 * Replaces this run's `'overall'` metrics.
 *
 * DELETE-THEN-INSERT, WHICH `predictions` WOULD NEVER ALLOW. The distinction is worth
 * stating because it looks inconsistent: `predictions` and `prediction_outcomes` are
 * append-only and the application role has no `DELETE` on them, because a past prediction
 * is EVIDENCE about the model (`DATA_MODEL.md §5`, `PRD2 §56`). `backtest_metrics` is
 * DERIVED — recomputable from those two tables at any time — so a stale row is not
 * evidence, it is a stale row. That is also why this job has no `--rehearse`: there is
 * nothing here that cannot simply be recomputed.
 *
 * All three scopes are written by this job now (`BACK-005` and `BACK-008` together), so
 * the delete covers all three: a partial replace would leave a previous run's era rows
 * beside this one's and nothing would say which was which.
 */
async function writeMetrics(
  pool: pg.Pool, runId: number, rows: readonly MetricsRow[],
): Promise<number> {
  const client = await pool.connect()
  let written = 0
  try {
    await client.query('BEGIN')
    await client.query(`DELETE FROM backtest_metrics WHERE run_id = $1`, [runId])
    for (const row of rows) {
      const result = await client.query(
        `INSERT INTO backtest_metrics (
           run_id, scope, scope_key, horizon, target, metric, n,
           accuracy, precision_up, recall_up, brier, ece, mean_edge, edge_ci_low, edge_ci_high,
           baseline_base_rate, baseline_always_up, baseline_random, baseline_buy_hold,
           calibration_bins)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20::jsonb)`,
        [runId, row.scope, row.scopeKey, row.horizon, row.target, row.metric, row.metrics.n,
          row.metrics.accuracy, row.metrics.precisionPositive, row.metrics.recallPositive,
          row.metrics.brier, row.metrics.ece, row.meanEdge,
          // NULL below the gate: no interval is published on fewer than ten blocks.
          row.edgeInterval.interval?.low ?? null, row.edgeInterval.interval?.high ?? null,
          row.benchmarks.baseRate, row.benchmarks.alwaysReached,
          row.benchmarks.random, row.benchmarks.buyHold,
          // The documented shape is [{bin,pred,obs,n}] (DATA_MODEL.md §6). Empty bins are
          // kept with n = 0 and null values — a decile the model never used is a fact.
          JSON.stringify(row.metrics.bins)])
      written += result.rowCount ?? 0
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
  return written
}

const pct = (v: number | null): string => v === null ? '   -  ' : `${(v * 100).toFixed(1)}%`.padStart(6)
const num = (v: number): string => v.toFixed(4).padStart(8)
const targetLabel = (t: number): string => `${t > 0 ? '+' : ''}${(t * 100).toFixed(0)}%`
const pp = (v: number): string => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(2)}`
const ci = (i: { readonly low: number; readonly high: number }): string => `[${pp(i.low)}, ${pp(i.high)}]pp`

function labelOf(row: MetricsRow): string {
  if (row.horizon !== null) {
    return `H=${row.horizon} ${row.metric === 'touch' ? 'touch' : 'end_above'} ${targetLabel(row.target!)}`
  }
  return row.scopeKey ?? 'overall'
}

/**
 * The benchmark block. **The base rate is the stated bar and is printed first**; the
 * random benchmark is printed with the sentence that says it is not the bar.
 *
 * Brier is lower-is-better, which reads backwards, so the verdict is spelled out in words
 * rather than left to the reader to infer from two decimals.
 */
function formatBenchmarks(b: Benchmarks): string[] {
  const beat = (other: number): string =>
    b.model < other ? 'model BETTER' : b.model > other ? 'model WORSE ' : 'identical   '
  const skill = b.skillVsBaseRate
  return [
    `    Brier — lower is better, over ${b.n} predictions`,
    `      model                 ${num(b.model)}`,
    `      base rate  ← THE BAR  ${num(b.baseRate)}   ${beat(b.baseRate)}`,
    `      always reached        ${num(b.alwaysReached)}   ${beat(b.alwaysReached)}`,
    `      always not reached    ${num(b.alwaysNotReached)}   ${beat(b.alwaysNotReached)}` +
    '   (= 1 − always reached, exactly)',
    `      random, seeded        ${num(b.random)}   ${beat(b.random)}` +
    '   — beating this is not an achievement (§10)',
    '',
    skill === null
      ? '    skill vs base rate: undefined — the base rate scored a perfect 0'
      : `    SKILL vs BASE RATE  ${(skill >= 0 ? '+' : '')}${(skill * 100).toFixed(2)}%` +
        `   — ${skill > 0 ? 'the conditioning helped'
          : skill === 0 ? 'the conditioning added exactly nothing'
          : 'the conditioning HURT'}`,
    `    buy & hold          ${(b.buyHold >= 0 ? '+' : '')}${(b.buyHold * 100).toFixed(2)}%` +
    '   — a mean total return, NOT a Brier score; not comparable to the rows above',
  ]
}

/** The reliability curve as text: predicted band against what actually happened. */
function formatCurve(bins: readonly CalibrationBin[]): string[] {
  const lines = ['    decile      n     predicted   realised    gap']
  for (const bin of bins) {
    const band = `${(bin.bin * 10).toString().padStart(3)}–${((bin.bin + 1) * 10).toString().padStart(3)}%`
    if (bin.n === 0 || bin.pred === null || bin.obs === null) {
      lines.push(`    ${band}       0          —          —      —   (never predicted)`)
      continue
    }
    const gap = bin.obs - bin.pred
    lines.push(`    ${band} ${String(bin.n).padStart(7)}     ${pct(bin.pred)}     ${pct(bin.obs)}` +
      ` ${(gap >= 0 ? '+' : '')}${(gap * 100).toFixed(1)}pp`)
  }
  return lines
}

/** The pooled edge line: the interval, or the reason there is none, and never a bare mean. */
function formatEdgeHeadline(meanEdge: number, e: EdgeIntervalReport): string[] {
  if (e.interval === null) {
    return [`    mean edge ${pp(meanEdge)}pp   · no interval — ${e.clusters} blocks of ${e.blockLength}` +
      ` trading days, fewer than ${EDGE_CI_MIN_CLUSTERS} (METHODOLOGY.md §7)`]
  }
  return [
    `    mean edge ${pp(meanEdge)}pp   95% CI ${ci(e.interval)}` +
    ` — cluster bootstrap over ${e.clusters} blocks of ${e.blockLength} trading days (ADR-020, BACK-010)`,
    `      naive on N = ${e.n}: ${ci(e.naive)} — the honest interval is ` +
    `${e.widthRatio === null ? '-' : e.widthRatio.toFixed(1)}× wider`,
  ]
}

/**
 * BACK-010's table, published whatever it says. The reading rules are
 * `packages/core/src/edgeinterval.ts`'s R1–R6 and are printed with the numbers, because an
 * interval excluding zero will otherwise be read as the thing it is not.
 */
function formatEdgeIntervals(summary: MetricsSummary): string[] {
  const all = [summary.overall, ...summary.cells, ...summary.byTicker, ...summary.byEra]
  const partitions = all.slice(1)
  const published = partitions.filter((r) => r.edgeInterval.interval !== null)
  const excluding = published.filter((r) => r.edgeInterval.containsZero === false)
  const anomalies = edgeAnomalies(all)
  const o = summary.overall.edgeInterval
  const flag = (v: boolean | null): string => v === null ? '  -' : v ? 'YES' : ' no'

  const lines = [
    '  EDGE INTERVAL — BACK-010, pre-registered before the run, published whatever it says',
    `    unit: disjoint L-trading-day blocks shared across tickers (ADR-020); L = the longest horizon in the row`,
    `    ${published.length} of ${partitions.length} partitions publish an interval; ` +
    `${excluding.length} of those exclude zero — about ${(published.length * 0.05).toFixed(1)} would by chance (R5)`,
    '    ⚠ excluding zero means the conditional figure sits systematically off the base rate. It is NOT',
    '      information — skill is that statistic (§10), and nothing here reopens ADR-018 (R4).',
  ]
  if (o.sensitivityRatio !== null) {
    lines.push(
      `    dependence beyond the block (R3): SE(${o.sensitivity[o.sensitivity.length - 1]!.blockLength})` +
      ` / SE(${o.blockLength}) = ${o.sensitivityRatio.toFixed(2)} on the pooled row, noise ` +
      `${o.sensitivityNoise!.toFixed(2)} — ${o.dependenceBeyondBlock
        ? 'FIRES: the stored interval UNDERSTATES the uncertainty'
        : 'quiet: the ADR-020 unit holds for edge'}`)
  }
  if (anomalies.length > 0) {
    lines.push(`    ✖ R2 ANOMALY in ${anomalies.length} row(s): ${anomalies.map(labelOf).join(', ')} — not storable`)
  }
  lines.push(
    '      partition                n    L     G   mean edge   95% CI               naive CI            ×naive  SE2L/SE  SE4L/SE  beyond  0 in CI',
  )
  for (const row of all) {
    const e = row.edgeInterval
    // Both coarser SEs are printed, so a reader can see whether the SE has levelled off
    // by 4L or is still climbing — in which case even 4L is a lower bound.
    const twice = e.sensitivity[0]!.se
    lines.push(
      `      ${labelOf(row).padEnd(20)}${String(e.n).padStart(7)}${String(e.blockLength).padStart(5)}` +
      `${String(e.clusters).padStart(6)}   ${pp(row.meanEdge).padStart(7)}pp  ` +
      `${(e.interval === null ? 'no interval (gate)' : ci(e.interval)).padEnd(21)}${ci(e.naive).padEnd(20)}` +
      `${(e.widthRatio === null ? '-' : e.widthRatio.toFixed(1)).padStart(6)}` +
      `${(twice === null || e.se === null || e.se === 0 ? '-' : (twice / e.se).toFixed(2)).padStart(9)}` +
      `${(e.sensitivityRatio === null ? '-' : e.sensitivityRatio.toFixed(2)).padStart(9)}` +
      `${flag(e.dependenceBeyondBlock).padStart(8)}${flag(e.containsZero).padStart(9)}`)
  }
  if (o.tickerIndependent.se !== null && o.se !== null) {
    lines.push(
      `    blocks resampled per ticker instead of together: SE ${(o.tickerIndependent.se * 100).toFixed(3)}pp` +
      ` vs ${(o.se * 100).toFixed(3)}pp on the pooled row — co-movement (§11.3) is worth` +
      ` ${(o.se / o.tickerIndependent.se).toFixed(2)}× in width`)
  }
  lines.push('')
  return lines
}

export function formatMetrics(summary: MetricsSummary): string {
  const m = summary.overall.metrics
  const lines = [
    `metrics ${summary.mode} · run ${summary.runId} · ${summary.scored} scored predictions` +
    (summary.mode === 'store' ? ` · ${summary.rowsWritten} rows written` : ''),
    '',
    // §11.4: calibration across all of them, not the best cell, is the honest scoreboard.
    '  OVERALL — every horizon, target and metric pooled (METHODOLOGY.md §11.4)',
    `    Brier ${num(m.brier)}   ECE ${num(m.ece)}   — the scoreboard (§10)`,
    ...formatEdgeHeadline(summary.overall.meanEdge, summary.overall.edgeInterval),
    `    realised ${pct(m.realisedFrequency)}   accuracy ${pct(m.accuracy)}` +
    `   precision ${pct(m.precisionPositive)}   recall ${pct(m.recallPositive)}`,
    // Accuracy is never printed without the number that makes it meaningless.
    `      — "always say no" scores ${pct(1 - m.realisedFrequency)} accuracy on this set.` +
    ' §10 scores CALIBRATION.',
    '',
    '  CALIBRATION CURVE — predicted band against what actually happened',
    ...formatCurve(m.bins),
    '',
    // METHODOLOGY.md §10: "Beating a coin flip is not an achievement; beating the base
    // rate is the bar." So the bar is named, the comparison is spelled out as a verdict,
    // and the coin flip is printed below it labelled as the low bar it is.
    '  BENCHMARKS — all on the identical prediction dates (METHODOLOGY.md §10)',
    ...formatBenchmarks(summary.overall.benchmarks),
    '',
  ]

  // Pooling cancels opposite biases, so the overall ECE can be — and here is — better
  // than almost every cell it is made of. Reporting it alone would be a flattery of
  // exactly the kind METHODOLOGY.md §11.4 warns about, from the other direction.
  const eces = summary.cells.map((c) => c.metrics.ece).sort((a, b) => a - b)
  if (eces.length > 0) {
    const median = eces.length % 2 === 1
      ? eces[(eces.length - 1) / 2]!
      : (eces[eces.length / 2 - 1]! + eces[eces.length / 2]!) / 2
    lines.push(
      `  PER-CELL ECE over ${eces.length} cells — best ${num(eces[0]!)}` +
      `  median ${num(median)}  worst ${num(eces[eces.length - 1]!)}`,
      `    ⚠ the pooled ECE above is ${num(m.ece)}, BETTER than ${eces.filter((e) => e > m.ece).length}` +
      ` of ${eces.length} cells — pooling cancels opposite biases and flatters the model`,
      '')

    // Calibration degrades with the horizon, and that is the clearest structure in the
    // result. Reported here rather than left to be read out of the cell table below.
    const horizons = [...new Set(summary.cells.map((c) => c.horizon!))].sort((a, b) => a - b)
    lines.push('  ECE BY HORIZON — the model is honest at short horizons and not at long ones')
    for (const horizon of horizons) {
      const cells = summary.cells.filter((c) => c.horizon === horizon)
      const mean = cells.reduce((t, c) => t + c.metrics.ece, 0) / cells.length
      lines.push(`    H=${String(horizon).padStart(2)}  mean ECE ${num(mean)}` +
        `  over ${cells.length} cells`)
    }
    lines.push('')
  }

  // BACK-008. METHODOLOGY.md §10: "A model that works only in 2020-2021 is a model that
  // learned one bull market." The question is not what the average is — BACK-006 answered
  // that — but whether it is the same everywhere, so the count of partitions with
  // POSITIVE skill is printed first and the full table follows, unflattering or not.
  for (const [label, group, caption] of [
    ['BY TICKER', summary.byTicker, 'a result that holds on 2 of 12 names is not a result'],
    ['BY 3-YEAR ERA', summary.byEra, 'a model that works in one era learned one era'],
  ] as const) {
    if (group.length === 0) continue
    const positive = group.filter((r) => (r.benchmarks.skillVsBaseRate ?? -1) > 0)
    lines.push(
      `  ${label} — skill vs base rate, published whatever it says (§10)`,
      `    positive skill in ${positive.length} of ${group.length} — ${caption}`,
      '      key            n      Brier      ECE     skill   mean edge')
    for (const row of [...group].sort((a, b) =>
      (b.benchmarks.skillVsBaseRate ?? 0) - (a.benchmarks.skillVsBaseRate ?? 0))) {
      const skill = row.benchmarks.skillVsBaseRate
      lines.push(
        `      ${(row.scopeKey ?? '').padEnd(11)}${String(row.metrics.n).padStart(7)}` +
        `${num(row.metrics.brier)}${num(row.metrics.ece)}` +
        `  ${skill === null ? '    -  ' : `${(skill >= 0 ? '+' : '')}${(skill * 100).toFixed(1)}%`.padStart(7)}` +
        `   ${(row.meanEdge >= 0 ? '+' : '')}${(row.meanEdge * 100).toFixed(2)}pp`)
    }
    lines.push('')
  }

  lines.push(...formatEdgeIntervals(summary))

  lines.push('  BY CELL — Brier / ECE / mean edge, worst calibration last')
  const sorted = [...summary.cells].sort((a, b) => a.metrics.ece - b.metrics.ece)
  for (const cell of sorted) {
    lines.push(
      `    H=${String(cell.horizon).padStart(2)} ${cell.metric === 'touch' ? 'touch   ' : 'end_above'}` +
      ` ${targetLabel(cell.target!).padStart(5)}  n ${String(cell.metrics.n).padStart(6)}` +
      `  Brier ${num(cell.metrics.brier)}  ECE ${num(cell.metrics.ece)}` +
      `  edge ${(cell.meanEdge >= 0 ? '+' : '')}${(cell.meanEdge * 100).toFixed(2)}pp` +
      `  skill ${cell.benchmarks.skillVsBaseRate === null ? '   -  '
        : `${(cell.benchmarks.skillVsBaseRate >= 0 ? '+' : '')}${(cell.benchmarks.skillVsBaseRate * 100).toFixed(1)}%`.padStart(6)}`)
  }
  return lines.join('\n')
}

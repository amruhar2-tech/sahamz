import type pg from 'pg'
import {
  scorePredictions, END_ABOVE_CELLS, TOUCH_CELLS,
  type CalibrationBin, type MetricSet, type PredictionMetric, type ScoredPrediction,
} from '@sahamz/core'

/**
 * Backtest metrics over a stored run (BACK-005).
 * docs/METHODOLOGY.md §10, docs/DATA_MODEL.md §6.
 *
 * WHAT THIS WRITES AND WHAT IT DOES NOT. `backtest_metrics` has columns for three
 * different tasks and this one fills exactly its own:
 *
 *   - `accuracy`, `precision_up`, `recall_up`, `brier`, `ece`, `calibration_bins` — here.
 *   - `baseline_*` — `BACK-006`, left `NULL`.
 *   - `scope` `'ticker'` and `'era'` — `BACK-008`, not written here. The delete below is
 *     scoped to `'overall'` so recomputing these cannot remove them.
 *   - `edge_ci_low` / `edge_ci_high` — **deliberately `NULL`, and escalated.** See below.
 *
 * ⚠ **`mean_edge` IS WRITTEN; ITS INTERVAL IS NOT, AND THAT IS A REFUSAL RATHER THAN AN
 * OMISSION.** The mean of the stored per-prediction edges needs no assumption and is
 * written. An interval around it needs one: how many INDEPENDENT observations does a
 * backtest contain? Prediction dates are five trading bars apart (`METHODOLOGY.md §9`)
 * while horizons run to sixty, so consecutive predictions share up to 55/60 of their
 * outcome window — and the nine cells of one date are computed from one analogue set.
 * Treating 423,657 rows as independent would produce an interval roughly an order of
 * magnitude too narrow: **the exact `n` versus `n_eff` error this project already caught
 * twice (`ADR-007`, `PROB-002`, `PROB-003`), one level up.**
 *
 * `ADR-007` fixes the rule for analogues — a new episode when the gap exceeds `H` — but
 * on a uniform 5-bar grid that rule yields ONE episode per ticker per horizon, and
 * whether that is the right unit for an evaluation set is a methodology decision, not an
 * implementer's. `AI_DEVELOPMENT.md §4.10` says stop and report. So the column stays
 * `NULL`, the reason is in `TASKS.md`, and **no interval is invented to fill it.** Note
 * that `METHODOLOGY.md §10`'s requirement that edge carry an interval is already met at
 * the prediction level (`PROB-004`); what is open is the interval around their mean.
 */

export type MetricsMode = 'dry-run' | 'store'

export interface MetricsRequest {
  readonly runId: number
  readonly mode: MetricsMode
  readonly log?: (message: string) => void
}

/** One partition of the run, scored. `scope_key` is `null` for `BACK-005`'s rows. */
export interface MetricsRow {
  readonly scope: 'overall'
  readonly scopeKey: string | null
  /** `null` on the pooled row: every horizon, target and metric together. */
  readonly horizon: number | null
  readonly target: number | null
  readonly metric: PredictionMetric | null
  readonly metrics: MetricSet
  readonly meanEdge: number
}

export interface MetricsSummary {
  readonly runId: number
  readonly mode: MetricsMode
  readonly scored: number
  readonly rowsWritten: number
  /** The pooled row — `METHODOLOGY.md §11.4`'s "calibration across all of them". */
  readonly overall: MetricsRow
  readonly cells: readonly MetricsRow[]
}

interface ScoredRow extends ScoredPrediction {
  readonly horizon: number
  readonly target: number
  readonly metric: PredictionMetric
  readonly edge: number
}

const LOAD_SQL = `
  SELECT p.horizon, p.target, p.metric, p.probability, p.edge, po.target_reached AS "targetReached"
    FROM predictions p
    JOIN prediction_outcomes po ON po.prediction_id = p.id
   WHERE p.backtest_run_id = $1
   ORDER BY p.id`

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

  const { rows } = await pool.query<ScoredRow>(LOAD_SQL, [request.runId])
  if (rows.length === 0) {
    // Not "a run with no skill" — a run that has not been evaluated, or does not exist.
    // Scoring nothing and reporting zeroes would be indistinguishable from the first.
    throw new Error(
      `runMetrics: run ${request.runId} has no evaluated predictions. ` +
      `Run \`npm run evaluate -- --store\` first (BACK-003).`)
  }
  log(`  ${rows.length} scored predictions in run ${request.runId}`)

  // METHODOLOGY.md §11.4: "Calibration across all of them, not the best cell, is the
  // honest scoreboard." So the pooled row is computed first and reported first.
  const overall = toRow(rows, null, null, null)
  const cells = CELLS
    .map((cell) => {
      const subset = rows.filter((r) =>
        r.horizon === cell.horizon && r.target === cell.target && r.metric === cell.metric)
      return subset.length === 0 ? null : toRow(subset, cell.horizon, cell.target, cell.metric)
    })
    .filter((row): row is MetricsRow => row !== null)

  let rowsWritten = 0
  if (request.mode === 'store') {
    rowsWritten = await writeMetrics(pool, request.runId, [overall, ...cells])
  }
  return { runId: request.runId, mode: request.mode, scored: rows.length, rowsWritten, overall, cells }
}

function toRow(
  rows: readonly ScoredRow[], horizon: number | null, target: number | null,
  metric: PredictionMetric | null,
): MetricsRow {
  return {
    scope: 'overall', scopeKey: null, horizon, target, metric,
    metrics: scorePredictions(rows),
    meanEdge: rows.reduce((total, r) => total + r.edge, 0) / rows.length,
  }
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
 * Scoped to `scope = 'overall'`, so `BACK-008`'s per-ticker and per-era rows for the same
 * run survive a recomputation of these.
 */
async function writeMetrics(
  pool: pg.Pool, runId: number, rows: readonly MetricsRow[],
): Promise<number> {
  const client = await pool.connect()
  let written = 0
  try {
    await client.query('BEGIN')
    await client.query(`DELETE FROM backtest_metrics WHERE run_id = $1 AND scope = 'overall'`, [runId])
    for (const row of rows) {
      const result = await client.query(
        `INSERT INTO backtest_metrics (
           run_id, scope, scope_key, horizon, target, metric, n,
           accuracy, precision_up, recall_up, brier, ece, mean_edge, calibration_bins)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)`,
        [runId, row.scope, row.scopeKey, row.horizon, row.target, row.metric, row.metrics.n,
          row.metrics.accuracy, row.metrics.precisionPositive, row.metrics.recallPositive,
          row.metrics.brier, row.metrics.ece, row.meanEdge,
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

export function formatMetrics(summary: MetricsSummary): string {
  const m = summary.overall.metrics
  const lines = [
    `metrics ${summary.mode} · run ${summary.runId} · ${summary.scored} scored predictions` +
    (summary.mode === 'store' ? ` · ${summary.rowsWritten} rows written` : ''),
    '',
    // §11.4: calibration across all of them, not the best cell, is the honest scoreboard.
    '  OVERALL — every horizon, target and metric pooled (METHODOLOGY.md §11.4)',
    `    Brier ${num(m.brier)}   ECE ${num(m.ece)}   — the scoreboard (§10)`,
    `    mean edge ${(summary.overall.meanEdge >= 0 ? '+' : '')}${(summary.overall.meanEdge * 100).toFixed(2)}pp` +
    '   · interval NOT computed — see BACK-005 in TASKS.md',
    `    realised ${pct(m.realisedFrequency)}   accuracy ${pct(m.accuracy)}` +
    `   precision ${pct(m.precisionPositive)}   recall ${pct(m.recallPositive)}`,
    // Accuracy is never printed without the number that makes it meaningless.
    `      — "always say no" scores ${pct(1 - m.realisedFrequency)} accuracy on this set.` +
    ' §10 scores CALIBRATION.',
    '',
    '  CALIBRATION CURVE — predicted band against what actually happened',
    ...formatCurve(m.bins),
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

  lines.push('  BY CELL — Brier / ECE / mean edge, worst calibration last')
  const sorted = [...summary.cells].sort((a, b) => a.metrics.ece - b.metrics.ece)
  for (const cell of sorted) {
    lines.push(
      `    H=${String(cell.horizon).padStart(2)} ${cell.metric === 'touch' ? 'touch   ' : 'end_above'}` +
      ` ${targetLabel(cell.target!).padStart(5)}  n ${String(cell.metrics.n).padStart(6)}` +
      `  Brier ${num(cell.metrics.brier)}  ECE ${num(cell.metrics.ece)}` +
      `  edge ${(cell.meanEdge >= 0 ? '+' : '')}${(cell.meanEdge * 100).toFixed(2)}pp`)
  }
  return lines.join('\n')
}

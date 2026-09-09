import type pg from 'pg'
import {
  evaluatePrediction,
  type EndAboveFlags, type EvaluablePrediction, type PredictionMetric,
  type PredictionOutcome, type RealisedOutcome, type TouchFlags,
} from '@sahamz/core'
import { SELECT_OUTCOME_FLAGS } from './candidates.js'

/**
 * Scoring stored predictions against what happened (BACK-003).
 * docs/METHODOLOGY.md §9, docs/DATA_MODEL.md §5.
 *
 * WHAT MAKES "ONLY AFTER THE HORIZON CLOSES" TRUE HERE. Nothing in this file decides it.
 * An `outcomes` row exists only where the full horizon is realised in the data
 * (`DATA_MODEL.md §4`), so the JOIN below is the rule — a prediction whose window is
 * still open simply has nothing to join to and is not selected. There is no date
 * comparison against "today" anywhere, and therefore no clock to get wrong: a live
 * prediction made this morning is unevaluable for exactly as long as it should be, and
 * becomes evaluable the moment `npm run compute` writes its outcome row. `core` re-checks
 * the date, the horizon and the window on every row it is handed.
 *
 * APPEND-ONLY, AND THE JOB IS SHAPED AROUND IT. `prediction_outcomes` grants the
 * application role `SELECT` and `INSERT` only (`migration 008`), and its primary key is
 * `prediction_id`. So this cannot re-score anything: it selects predictions that have no
 * outcome row yet and inserts. There is no `ON CONFLICT` and no upsert — re-running is
 * safe because the `NOT EXISTS` makes it a no-op, not because a conflict is swallowed.
 *
 * `--rehearse` exists for the same reason it does on the harness: there is no test
 * database, `prediction_outcomes` cannot be un-inserted, and a real insert that rolls
 * back is the only honest way to exercise the write path first.
 */

export type EvaluateMode = 'dry-run' | 'rehearse' | 'store'

export interface EvaluateRequest {
  readonly mode: EvaluateMode
  /** Restricts to one backtest run. Omit for every unevaluated prediction, live included. */
  readonly runId?: number
  readonly log?: (message: string) => void
}

export interface EvaluateSummary {
  readonly mode: EvaluateMode
  /** Predictions whose horizon has closed and which had no outcome row yet. */
  readonly evaluated: number
  /** Rows the insert accepted. Committed under `store`, rolled back under `rehearse`. */
  readonly written: number
  readonly targetReached: number
  readonly correct: number
  /** Predictions still waiting for their horizon to close. Not an error. */
  readonly pending: number
  /** Already scored before this run started. Re-running is a no-op, by design. */
  readonly alreadyEvaluated: number
}

/**
 * Unevaluated predictions whose outcome exists, newest id last so paging is stable.
 *
 * The join carries the whole outcome row — the nine flags under the names `core` keys
 * them by, via the shared `SELECT_OUTCOME_FLAGS`, so no flag is chosen in SQL. Which
 * column answers which question is `evaluation.ts`'s decision and is made once, from the
 * same cell tables that define the surface (`METHODOLOGY.md §5.1`).
 */
const PENDING_SQL = `
  SELECT p.id, to_char(p.prediction_date,'YYYY-MM-DD') AS "predictionDate",
         p.horizon, p.target, p.metric, p.probability,
         to_char(o.date,'YYYY-MM-DD') AS "outcomeDate", o.horizon AS "outcomeHorizon",
         to_char(o.end_date,'YYYY-MM-DD') AS "endDate",
         o.fwd_return_sa::float8 AS "fwdReturnSa",
         ${SELECT_OUTCOME_FLAGS}
    FROM predictions p
    JOIN outcomes o
      ON o.stock_id = p.stock_id AND o.date = p.prediction_date AND o.horizon = p.horizon
   WHERE NOT EXISTS (SELECT 1 FROM prediction_outcomes po WHERE po.prediction_id = p.id)
     AND ($1::int IS NULL OR p.backtest_run_id = $1)
     AND p.id > $2
   ORDER BY p.id
   LIMIT $3`

type PendingRow = EvaluablePrediction & TouchFlags & EndAboveFlags & {
  outcomeDate: string; outcomeHorizon: number; endDate: string; fwdReturnSa: number
  metric: PredictionMetric
}

/** Rows per round trip. Bounds memory; the insert batches separately. */
const PAGE = 2_000
/** Parameters per row; keep in step with the column list in `insertOutcomes`. */
const COLUMNS_PER_ROW = 5
const INSERT_BATCH = 1_000

export async function runEvaluation(
  pool: pg.Pool, request: EvaluateRequest,
): Promise<EvaluateSummary> {
  const log = request.log ?? (() => {})
  const runId = request.runId ?? null

  const { rows: [before] } = await pool.query<{ pending: string; done: string }>(
    `SELECT count(*) FILTER (WHERE NOT EXISTS (
              SELECT 1 FROM outcomes o WHERE o.stock_id = p.stock_id
                AND o.date = p.prediction_date AND o.horizon = p.horizon))::text AS pending,
            count(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM prediction_outcomes po WHERE po.prediction_id = p.id))::text AS done
       FROM predictions p WHERE ($1::int IS NULL OR p.backtest_run_id = $1)`, [runId])

  let lastId = 0
  let evaluated = 0, written = 0, targetReached = 0, correct = 0

  for (;;) {
    const { rows } = await pool.query<PendingRow>(PENDING_SQL, [runId, lastId, PAGE])
    if (rows.length === 0) break
    lastId = rows[rows.length - 1]!.id

    const outcomes = rows.map((row): PredictionOutcome => {
      const realised: RealisedOutcome = {
        date: row.outcomeDate,
        horizon: Number(row.outcomeHorizon),
        endDate: row.endDate,
        fwdReturnSa: row.fwdReturnSa,
        // The stored row travels in intact. No flag is picked out here.
        flags: row,
      }
      return evaluatePrediction({
        id: Number(row.id), predictionDate: row.predictionDate, horizon: Number(row.horizon),
        target: row.target, metric: row.metric, probability: row.probability,
      }, realised)
    })

    evaluated += outcomes.length
    for (const outcome of outcomes) {
      if (outcome.targetReached) targetReached++
      if (outcome.correct) correct++
    }
    if (request.mode !== 'dry-run') {
      written += await insertOutcomes(pool, outcomes, request.mode === 'store')
    }
    log(`  evaluated ${evaluated} · through prediction id ${lastId}`)
  }

  return {
    mode: request.mode,
    evaluated,
    written,
    targetReached,
    correct,
    pending: Number(before!.pending),
    alreadyEvaluated: Number(before!.done),
  }
}

async function insertOutcomes(
  pool: pg.Pool, rows: readonly PredictionOutcome[], commit: boolean,
): Promise<number> {
  const raw = await pool.connect()
  let written = 0
  try {
    await raw.query('BEGIN')
    for (let start = 0; start < rows.length; start += INSERT_BATCH) {
      const chunk = rows.slice(start, start + INSERT_BATCH)
      const values: unknown[] = []
      const tuples = chunk.map((row, i) => {
        const p = i * COLUMNS_PER_ROW
        values.push(row.predictionId, row.actualReturn, row.targetReached, row.correct,
          row.evaluationDate)
        return `($${p + 1},$${p + 2},$${p + 3},$${p + 4},$${p + 5})`
      })
      const result = await raw.query(
        `INSERT INTO prediction_outcomes
           (prediction_id, actual_return, target_reached, correct, evaluation_date)
         VALUES ${tuples.join(',')}`, values)
      written += result.rowCount ?? 0
    }
    // The only difference between a rehearsal and a real run. Everything above has
    // already happened by the time this line is reached.
    await raw.query(commit ? 'COMMIT' : 'ROLLBACK')
  } catch (error) {
    await raw.query('ROLLBACK')
    throw error
  } finally {
    raw.release()
  }
  return written
}

export function formatEvaluation(summary: EvaluateSummary): string {
  const pct = (part: number, whole: number): string =>
    whole === 0 ? '  -  ' : `${((part / whole) * 100).toFixed(1)}%`.padStart(6)
  return [
    `evaluation ${summary.mode}` +
    (summary.mode === 'rehearse' ? ' — every transaction rolled back, nothing survives' : ''),
    `  evaluated ${summary.evaluated}` +
    `  ·  ${summary.mode === 'rehearse' ? 'accepted then rolled back' : 'written'} ${summary.written}`,
    `  already evaluated before this run ${summary.alreadyEvaluated}` +
    `  ·  still waiting for the horizon to close ${summary.pending}`,
    '',
    `  target reached ${summary.targetReached}/${summary.evaluated} ${pct(summary.targetReached, summary.evaluated)}`,
    // METHODOLOGY.md §10 is explicit that calibration, not accuracy, is the primary
    // metric — so this number is printed with the reason it is not the scoreboard.
    `  correct        ${summary.correct}/${summary.evaluated} ${pct(summary.correct, summary.evaluated)}` +
    '   — thresholded at 0.5; §10 scores CALIBRATION, not accuracy (BACK-005)',
  ].join('\n')
}

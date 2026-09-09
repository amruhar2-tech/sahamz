import { createHash } from 'node:crypto'
import type pg from 'pg'
import {
  BACKTEST_START_BAR, BACKTEST_STEP_BARS, HORIZONS, MODEL_VERSION,
  analyseQuery, canonicalAnalysis, evidenceLevel, pointInTimeBaseRates, predictionRows,
  publishAnalysis, toFeatureVector, walkForwardSchedule,
  type BaseRates, type EvidenceCandidate, type EvidenceLevel, type FeatureVector,
  type PredictionRow, type ScheduleEntry,
} from '@sahamz/core'
import { FEATURE_VERSION } from './compute.js'
import {
  SELECT_FEATURES, SELECT_OUTCOME_FLAGS, rowToCandidate, type CandidateRow,
} from './candidates.js'

/**
 * The walk-forward harness (BACK-001). docs/METHODOLOGY.md §9.
 *
 * `AI_DEVELOPMENT.md §3` calls this the highest-risk file in the repository, and the
 * risk is specific: a leaking backtest does not crash, it *flatters*. So the design here
 * is mostly about what this file is NOT allowed to contain.
 *
 * 1. **No candidate filter.** The SQL below has no `end_date <` and no `bar_index >=`.
 *    Not a correct one — none at all. Conditions 2 and 4 (`METHODOLOGY.md §4`) exist in
 *    `findAnalogues` and are re-asserted there on every candidate this file hands over.
 *    The live path pre-filters for speed and says so; this one does not even do that, so
 *    there is no second copy of the predicate to get right, which is precisely the leak
 *    `plans/current-plan.md` names. `backtest.test.ts` greps this file to keep it true.
 *
 * 2. **No second analysis path.** Search, the analogue-to-outcome join and the frequency
 *    surface are `analyseQuery`, the same function `analogues.ts` calls. Not a copy of
 *    it: `ARCHITECTURE.md §2` asks for "the same function, differing only in the bars
 *    handed to it", and that is literally what the difference is here.
 *
 * 3. **No access to `base_rates`, enforced while the run is happening.** The view spans
 *    all history, so reading it inside a run compares a point-in-time probability against
 *    a future-informed reference — a look-ahead leak in the one number `METHODOLOGY.md
 *    §10` calls the acid test (`DATA_MODEL.md §8`). `BACK-004` supplies the honest
 *    replacement, `pointInTimeBaseRates`, computed from the candidate pool this file
 *    already holds and touching no database at all. Two things then guarantee the
 *    assertion rather than describe it: a `BaseRateSource` is handed no client and no
 *    stock id, so it *cannot* query anything; and every statement a run issues goes
 *    through `guarded()` below, which refuses SQL naming the view.
 *
 * 4. **No clock and no randomness.** Timestamps are database defaults. The harness
 *    consumes no random numbers at all — `config.seed` is recorded for `BACK-006`'s
 *    seeded-random benchmark, not used here — so a run is a pure function of the
 *    dataset, the config and the base rate source.
 *
 * WHAT A DRY RUN IS FOR. It computes every prediction and reports the evidence, without
 * a base rate and without writing anything. That is the whole harness under load minus
 * one injected input, so it is what `BACK-001` can honestly verify today: the schedule,
 * the pool loading, the search, the clustering, the gate, and byte-identical
 * reproducibility across two runs.
 */

/**
 * Where a run's unconditional frequencies come from.
 *
 * SYNCHRONOUS, AND HANDED NOTHING BUT THE POOL. No client, no `stock_id`, no `Promise` —
 * an implementation is given the candidates for this stock and horizon and the date being
 * predicted, and that is all it can see. It therefore cannot read `base_rates`, cannot
 * read anything else either, and cannot reach past `queryDate`, because the pool it is
 * handed is filtered by `eligibleCandidates` inside `pointInTimeBaseRates`. The contract
 * of `METHODOLOGY.md §10` — only data that existed on `queryDate` — is structural here
 * rather than a rule an implementation is asked to follow.
 *
 * It stays a port rather than a direct call for one reason: `BACK-007` may need to
 * compare a second definition out-of-sample, and `config.baseRateSource` records which
 * one a stored run used.
 */
export interface BaseRateSource {
  /** Recorded in `backtest_runs.config`, so a stored run says where its base rate came from. */
  readonly id: string
  baseRatesFor(
    candidates: readonly EvidenceCandidate[], queryDate: string, horizon: number,
  ): BaseRates
}

/**
 * The one implementation (`BACK-004`): the eligible pool at `queryDate`, unconditioned.
 *
 * `horizon` is not passed on because it is already in the pool — the caller builds one
 * pool per horizon, and each candidate's `endDate` and outcome flags are that horizon's.
 * Taking it as a parameter and ignoring it would invite someone to "fix" that by
 * re-deriving the window here, which is where off-by-one leakage lives.
 */
export const POINT_IN_TIME_BASE_RATES: BaseRateSource = Object.freeze({
  id: 'point-in-time/eligible-pool',
  baseRatesFor: (candidates: readonly EvidenceCandidate[], queryDate: string): BaseRates =>
    pointInTimeBaseRates(candidates, queryDate),
})

interface CommonRequest {
  /**
   * Required in BOTH modes. It was optional-by-union while `BACK-001` had no honest
   * implementation; now that one exists and costs nothing, a dry run computes the same
   * payload a stored run would — so the two are comparable, and `ADR-012`'s rule that a
   * probability never travels without its base rate has no mode-shaped exception.
   */
  readonly baseRates: BaseRateSource
  readonly tickers?: readonly string[]
  readonly horizons?: readonly number[]
  readonly startBar?: number
  readonly step?: number
  /** Recorded in `config` for `BACK-006`. This harness consumes no randomness. */
  readonly seed?: number
  /** Caps prediction dates per ticker. For smoke runs; recorded in `config` when set. */
  readonly maxDatesPerTicker?: number
  readonly log?: (message: string) => void
}

/**
 * What a run does with what it computes.
 *
 *   `dry-run`   computes and reports. Touches no write path at all.
 *   `rehearse`  runs the REAL insert — same statements, same batches, same constraints —
 *               and rolls every transaction back. Nothing survives.
 *   `store`     the same, committed.
 *
 * `rehearse` exists because of an asymmetry, not for symmetry's sake. There is no test
 * database in this repository, so the insert path cannot be exercised by the suite; and
 * `predictions` is append-only with a unique key that excludes the run id, so a store run
 * that fails on its ninth ticker leaves eight tickers' rows permanently in place and
 * blocks a clean retry. A rehearsal turns that into a six-minute rollback.
 */
export type BacktestRequest = CommonRequest & { readonly mode: 'dry-run' | 'rehearse' | 'store' }

export interface BacktestSummary {
  /** `backtest_runs.id`. `null` for a dry run, which creates no run. */
  readonly runId: number | null
  readonly mode: 'dry-run' | 'rehearse' | 'store'
  readonly modelVersion: string
  readonly featureVersion: string
  readonly datasetVersion: string
  readonly tickers: readonly string[]
  readonly horizons: readonly number[]
  /** Distinct prediction dates on the step grid, summed over tickers. */
  readonly predictionDates: number
  /** Prediction dates x horizons — one `analyseQuery` call each. */
  readonly searches: number
  /** Searches by evidence level. `INSUFFICIENT` ones publish and store nothing (§7). */
  readonly byEvidence: Readonly<Record<EvidenceLevel, number>>
  /** Matching days and independent episodes, summed over searches. `n / n_eff` is ADR-007. */
  readonly totalN: number
  readonly totalNEff: number
  /** Rows the insert accepted. Committed under `store`; rolled back under `rehearse`. */
  readonly storedRows: number
  /** Rows a store run would write — computed identically in both modes. */
  readonly publishableRows: number
  /**
   * `p̂ − base_rate` summed over every published cell, and how many were negative.
   *
   * `METHODOLOGY.md §10` calls this the acid test and `ADR-012` forbids hiding it, so the
   * harness reports it even though `BACK-005` and `BACK-008` own the rigorous version —
   * per horizon, per ticker, per era, each with an interval. A mean over the whole
   * surface is a sanity reading, not the `G3` verdict.
   */
  readonly edgeSum: number
  readonly edgeNegative: number
  /** `BaseRateSource.id` — a run says where its unconditional frequencies came from. */
  readonly baseRateSource: string
  /**
   * SHA-256 over every query's canonical form, in ticker/horizon/date order.
   * Two runs of the same dataset and model version must agree (`METHODOLOGY.md §9`).
   */
  readonly digest: string
}

/**
 * `BACK-004`'s assertion, enforced while the run happens rather than by a grep.
 *
 * Every statement a run issues goes through here, and one naming `base_rates` throws.
 * `test/base-rates.test.ts` already pins that no source file queries the view; this
 * catches the case that guard structurally cannot — a query assembled at runtime, or one
 * reached through a helper in another module. Neither exists today. The point is that
 * adding one is not enough to leak: it has to get past this too, and this fails the run
 * rather than quietly returning a better-looking number.
 */
const FORBIDDEN_IN_A_RUN = /\bbase_rates\b/i

export interface Queryable {
  query: <R extends pg.QueryResultRow>(text: string, values?: readonly unknown[]) => Promise<pg.QueryResult<R>>
}

export function guarded(client: Queryable): Queryable {
  return {
    query: async <R extends pg.QueryResultRow>(text: string, values?: readonly unknown[]) => {
      if (FORBIDDEN_IN_A_RUN.test(text)) {
        throw new Error(
          'runBacktest: a backtest run queried `base_rates`. That view spans all history, ' +
          'so at a prediction date it already knows the future (DATA_MODEL.md §8, BACK-004). ' +
          `Use \`pointInTimeBaseRates\`. Refused query: ${text.trim().slice(0, 200)}`)
      }
      return client.query<R>(text, values as unknown[])
    },
  }
}

/** The nine outcome flags plus the features, for a whole stock at one horizon. */
const POOL_SQL = `
  SELECT to_char(f.date,'YYYY-MM-DD') AS date, f.bar_index AS "barIndex",
         to_char(o.end_date,'YYYY-MM-DD') AS "endDate",
         ${SELECT_OUTCOME_FLAGS}, ${SELECT_FEATURES}
    FROM features f
    JOIN outcomes o ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $3
   WHERE f.stock_id = $1 AND f.feature_version = $2
   ORDER BY f.bar_index`

/**
 * Every eligible date of a stock with its feature vector. The schedule is applied in
 * `walkForwardSchedule`, not here — see its header for why the two parameters in it are
 * methodology rather than SQL.
 */
const DATES_SQL = `
  SELECT to_char(f.date,'YYYY-MM-DD') AS date, f.bar_index AS "barIndex", ${SELECT_FEATURES}
    FROM features f
   WHERE f.stock_id = $1 AND f.feature_version = $2
   ORDER BY f.bar_index`

type DateRow = Record<string, number> & { date: string; barIndex: number }

export async function runBacktest(
  pool: pg.Pool, request: BacktestRequest,
): Promise<BacktestSummary> {
  const log = request.log ?? (() => {})
  const startBar = request.startBar ?? BACKTEST_START_BAR
  const step = request.step ?? BACKTEST_STEP_BARS
  const horizons = [...(request.horizons ?? HORIZONS)].sort((a, b) => a - b)

  // Everything this run touches the database through. Nothing below uses `pool` except
  // `insertPredictions`, which guards its own transaction client the same way.
  const db = guarded(pool)

  const { rows: stocks } = await db.query<{ id: number; ticker: string }>(
    `SELECT id, ticker FROM stocks WHERE active AND status = 'OK' ORDER BY ticker`)
  const selected = request.tickers
    ? stocks.filter((s) => request.tickers!.includes(s.ticker))
    : stocks
  if (selected.length === 0) throw new Error('runBacktest: no OK stocks selected')

  const datasetVersion = await currentDatasetVersion(db)
  const config = {
    startBar, step, horizons,
    k: 250, minSimilarity: 0.80, minBarIndex: 500,
    seed: request.seed ?? 0,
    baseRateSource: request.mode === 'store' ? request.baseRates.id : null,
    ...(request.maxDatesPerTicker === undefined ? {} : { maxDatesPerTicker: request.maxDatesPerTicker }),
  }

  // A rehearsal creates a real run row too, so the foreign key and the `config` JSONB are
  // exercised rather than assumed. It is deleted again at the end.
  const writes = request.mode !== 'dry-run'
  const runId = writes ? await startRun(db, datasetVersion, config) : null

  // Hashed incrementally in a fixed order — ticker ascending, then horizon, then date —
  // so the digest describes the predictions and not the order they were computed in.
  const hash = createHash('sha256')
  const byEvidence: Record<EvidenceLevel, number> = { STRONG: 0, LIMITED: 0, INSUFFICIENT: 0 }
  let predictionDates = 0, searches = 0, totalN = 0, totalNEff = 0
  let storedRows = 0, publishableRows = 0
  let edgeSum = 0, edgeNegative = 0

  try {
    for (const stock of selected) {
      const { rows: dateRows } = await db.query<DateRow>(DATES_SQL, [stock.id, FEATURE_VERSION])
      const schedule = capped(
        walkForwardSchedule(dateRows.map(toScheduleEntry), { startBar, step }),
        request.maxDatesPerTicker,
      )
      const vectors = new Map(dateRows.map((r) => [r.date, toFeatureVector(r as unknown as FeatureVector)]))
      predictionDates += schedule.length

      for (const horizon of horizons) {
        const { rows: poolRows } = await db.query<CandidateRow>(
          POOL_SQL, [stock.id, FEATURE_VERSION, horizon])
        // Loaded whole, once per stock and horizon, and handed over unfiltered. See
        // point 1 in the header — this is the reason there is nothing to filter with.
        const candidates: EvidenceCandidate[] = poolRows.map(rowToCandidate)

        const batch: PredictionRow[] = []
        for (const entry of schedule) {
          const query = vectors.get(entry.date)
          if (!query) throw new Error(`${stock.ticker} ${entry.date}: scheduled date has no feature vector`)

          const analysis = analyseQuery(query, candidates, entry.date, horizon)
          hash.update(canonicalAnalysis(stock.ticker, analysis))
          hash.update('\n')

          searches++
          totalN += analysis.search.n
          totalNEff += analysis.frequencies.nEff
          byEvidence[evidenceLevel(analysis.frequencies.nEff)]++

          // The gate is `n_eff` alone (METHODOLOGY.md §7), so how many rows this
          // prediction is worth is known before the base rate is: below the gate none,
          // above it every cell of the surface.
          const publishable = evidenceLevel(analysis.frequencies.nEff) === 'INSUFFICIENT'
            ? 0
            : analysis.frequencies.touch.length + analysis.frequencies.endAbove.length
          publishableRows += publishable

          if (publishable > 0) {
            // The SAME pool the search was given. Not re-loaded and not re-filtered:
            // `pointInTimeBaseRates` applies `eligibleCandidates` itself, so the base
            // rate is measured over exactly the population the analogues came from
            // (METHODOLOGY.md §10, "the same eligible history").
            const baseRates = request.baseRates.baseRatesFor(candidates, entry.date, horizon)
            const rows = predictionRows(analysis, publishAnalysis(analysis.frequencies, baseRates))
            // The gate and the payload must agree on how much evidence there is. They
            // are computed from the same `n_eff` by different code, so a disagreement
            // means one of them is broken, and storing either answer would hide it.
            if (rows.length !== publishable) {
              throw new Error(
                `${stock.ticker} ${entry.date} H=${horizon}: gate expects ${publishable} rows, ` +
                `the payload produced ${rows.length}`)
            }
            for (const row of rows) {
              edgeSum += row.edge
              if (row.edge < 0) edgeNegative++
            }
            if (writes) batch.push(...rows)
          }
        }

        if (runId !== null && batch.length > 0) {
          storedRows += await insertPredictions(
            pool, runId, stock.id, datasetVersion, batch, request.mode === 'store')
        }
        log(`  ${stock.ticker.padEnd(6)} H=${String(horizon).padStart(2)}` +
            `  pool ${String(poolRows.length).padStart(6)}  dates ${String(schedule.length).padStart(5)}`)
      }
    }
  } catch (error) {
    if (runId !== null) await failRun(db, runId, (error as Error).message)
    throw error
  }

  if (runId !== null && request.mode === 'store') {
    await db.query(
      `UPDATE backtest_runs SET status = 'COMPLETED', finished_at = now(), prediction_count = $2
        WHERE id = $1`, [runId, storedRows])
  }
  if (runId !== null && request.mode === 'rehearse') {
    // Nothing rehearsed may outlive the rehearsal, including the run row. `predictions`
    // is append-only but `backtest_runs` is not, so this is a delete the role can do.
    await db.query(`DELETE FROM backtest_runs WHERE id = $1`, [runId])
  }

  return {
    runId,
    mode: request.mode,
    modelVersion: MODEL_VERSION,
    featureVersion: FEATURE_VERSION,
    datasetVersion,
    tickers: selected.map((s) => s.ticker),
    horizons,
    predictionDates,
    searches,
    byEvidence,
    totalN,
    totalNEff,
    storedRows,
    publishableRows,
    edgeSum,
    edgeNegative,
    baseRateSource: request.baseRates.id,
    digest: hash.digest('hex'),
  }
}

const toScheduleEntry = (r: DateRow): ScheduleEntry => ({ date: r.date, barIndex: Number(r.barIndex) })

/** The EARLIEST dates, not a sample — a smoke run must still start where §9 starts. */
const capped = (schedule: ScheduleEntry[], max: number | undefined): ScheduleEntry[] =>
  max === undefined ? schedule : schedule.slice(0, max)

/**
 * `METHODOLOGY.md §12`: "`dataset_version` is the ingestion run id." Read from the data
 * rather than passed in, so a stored run cannot claim a snapshot it was not computed on.
 */
async function currentDatasetVersion(db: Queryable): Promise<string> {
  const { rows } = await db.query<{ dataset_version: string }>(
    `SELECT dataset_version FROM ingestion_runs
      WHERE status = 'COMPLETED' ORDER BY finished_at DESC, id DESC LIMIT 1`)
  const version = rows[0]?.dataset_version
  if (!version) {
    throw new Error('runBacktest: no COMPLETED ingestion run — there is no dataset version to record')
  }
  return version
}

async function startRun(
  db: Queryable, datasetVersion: string, config: Record<string, unknown>,
): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO backtest_runs (model_version, feature_version, dataset_version, config)
     VALUES ($1,$2,$3,$4) RETURNING id`,
    [MODEL_VERSION, FEATURE_VERSION, datasetVersion, JSON.stringify(config)])
  return rows[0]!.id
}

async function failRun(db: Queryable, runId: number, error: string): Promise<void> {
  await db.query(
    `UPDATE backtest_runs SET status = 'FAILED', finished_at = now(), error = $2 WHERE id = $1`,
    [runId, error])
}

/** Bound parameters per row. Keep in step with the column list in `insertPredictions`. */
const COLUMNS_PER_ROW = 19
/** Postgres caps a statement at 65535 parameters; this leaves room and bounds memory. */
const INSERT_BATCH = 400

/**
 * Appends to `predictions`, in batches, inside one transaction per stock and horizon.
 *
 * There is no `ON CONFLICT` clause. `predictions` is append-only — the application role
 * has no `UPDATE` and no `DELETE` (`migration 008`) — and its unique key is
 * `(stock_id, prediction_date, horizon, target, metric, model_version, feature_version)`,
 * which deliberately does not include the run. So re-running a backtest at the same
 * model and feature version fails loudly on the second run rather than quietly skipping
 * or overwriting: the first run's predictions are evidence about the model and they
 * stay (`DATA_MODEL.md §5`, `PRD2 §56`). Bump `model_version` to record a new one.
 */
async function insertPredictions(
  pool: pg.Pool, runId: number, stockId: number, datasetVersion: string,
  rows: readonly PredictionRow[], commit: boolean,
): Promise<number> {
  const raw = await pool.connect()
  const client = guarded(raw)
  let written = 0
  try {
    await client.query('BEGIN')
    for (let start = 0; start < rows.length; start += INSERT_BATCH) {
      const chunk = rows.slice(start, start + INSERT_BATCH)
      const values: unknown[] = []
      const tuples = chunk.map((row, i) => {
        const p = i * COLUMNS_PER_ROW
        // Every value is bound, the two version constants included. They are module
        // constants rather than input, so interpolating them would be safe today and
        // would be the line someone edits when a version becomes a parameter.
        values.push(
          stockId, row.predictionDate, row.horizon, row.target, row.metric,
          row.probability, row.ciLow, row.ciHigh, row.sampleSize, row.effectiveSampleSize,
          row.directionScore, row.baseRate, row.edge, row.analogueDates, row.similarityMin,
          MODEL_VERSION, FEATURE_VERSION, datasetVersion, runId)
        return `($${p + 1},$${p + 2},$${p + 3},$${p + 4},$${p + 5},$${p + 6},$${p + 7},$${p + 8},` +
               `$${p + 9},$${p + 10},$${p + 11},$${p + 12},$${p + 13},$${p + 14}::date[],$${p + 15},` +
               `$${p + 16},$${p + 17},$${p + 18},$${p + 19})`
      })
      const result = await client.query(
        `INSERT INTO predictions (
           stock_id, prediction_date, horizon, target, metric,
           probability, ci_low, ci_high, sample_size, effective_sample_size,
           direction_score, base_rate, edge, analogue_dates, similarity_min,
           model_version, feature_version, dataset_version, backtest_run_id)
         VALUES ${tuples.join(',')}`, values)
      written += result.rowCount ?? 0
    }
    // The ONLY difference between a rehearsal and a real run. Everything above — the
    // statements, the batching, every CHECK constraint, the `::date[]` binding — has
    // already happened by the time this line is reached.
    await client.query(commit ? 'COMMIT' : 'ROLLBACK')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    raw.release()
  }
  return written
}

export function formatBacktest(summary: BacktestSummary): string {
  const publishedSearches = summary.byEvidence.STRONG + summary.byEvidence.LIMITED
  const pct = (part: number, whole: number): string =>
    whole === 0 ? '  -  ' : `${((part / whole) * 100).toFixed(1)}%`.padStart(6)
  return [
    `backtest ${summary.mode}${summary.runId === null ? '' : ` · run ${summary.runId}`}` +
    (summary.mode === 'rehearse' ? ' — every transaction rolled back, nothing survives' : ''),
    `  ${summary.modelVersion} · ${summary.featureVersion} · ${summary.datasetVersion}`,
    `  ${summary.tickers.length} tickers · horizons ${summary.horizons.join(',')}` +
    ` · ${summary.predictionDates} prediction dates · ${summary.searches} searches`,
    '',
    `  evidence  STRONG ${String(summary.byEvidence.STRONG).padStart(6)} ${pct(summary.byEvidence.STRONG, summary.searches)}`,
    `            LIMITED${String(summary.byEvidence.LIMITED).padStart(7)} ${pct(summary.byEvidence.LIMITED, summary.searches)}`,
    `            INSUFF.${String(summary.byEvidence.INSUFFICIENT).padStart(7)} ${pct(summary.byEvidence.INSUFFICIENT, summary.searches)}` +
    '   — publishes nothing (METHODOLOGY.md §7)',
    '',
    // ADR-007: the gap between these two is the correction the product is built on, so
    // it is reported rather than left to be inferred from the interval widths.
    `  n ${summary.totalN} over ${summary.searches} searches · n_eff ${summary.totalNEff}` +
    (summary.totalNEff === 0 ? '' : ` · n/n_eff ${(summary.totalN / summary.totalNEff).toFixed(1)}x`),
    `  publishable rows ${summary.publishableRows} from ${publishedSearches} published searches` +
    `  ·  ${summary.mode === 'rehearse' ? 'accepted then rolled back' : 'stored'} ${summary.storedRows}`,
    '',
    // ADR-012: allowed to be bad, not allowed to be hidden. Printed unconditionally,
    // including when it is negative, and labelled as what it is — a mean over the whole
    // surface, not the per-horizon calibrated verdict BACK-005 and BACK-008 produce.
    `  base rate ${summary.baseRateSource}`,
    summary.publishableRows === 0
      ? '  mean edge — no published cell, so there is nothing to average'
      : `  mean edge ${((summary.edgeSum / summary.publishableRows) * 100 >= 0 ? '+' : '')}` +
        `${((summary.edgeSum / summary.publishableRows) * 100).toFixed(2)}pp` +
        ` · negative ${summary.edgeNegative}/${summary.publishableRows}` +
        ` ${pct(summary.edgeNegative, summary.publishableRows)}` +
        '   — a sanity reading; G3 is BACK-005 and BACK-008',
    `  digest ${summary.digest}`,
  ].join('\n')
}

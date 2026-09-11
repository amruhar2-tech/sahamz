import type pg from 'pg'

/**
 * The latest reconciliation per stock, DEFINED ONCE (`UI-008`). `DATA_INTEGRITY.md`,
 * `ADR-014`.
 *
 * Three routes report it: `/api/data-status` in full, and `/api/stocks` and
 * `/api/stocks/:ticker` as the `{ status, runAt }` the badge needs. "Latest" is an ordering
 * — `run_at`, then `id` for two runs in the same instant — and if each route spelled it,
 * the badge beside a ticker and the status page it links to could name two different runs.
 * The same fact shown twice has to be the same fact.
 *
 * A FAILED reconciliation is REPORTED, never acted on here. `stocks.status` is what gates
 * analysis, and `ADR-014` requires a failure to be confirmed before it changes that — so
 * GOOGL's `FAILED` run beside its `OK` status is shown to the reader, and its base rate is
 * still published.
 *
 * The summary is served from dataset-keyed, cached routes, while a reconciliation can land
 * without a new dataset version. It can therefore trail a new run by up to the LRU's TTL
 * (`cache.ts`); `runAt` travels with it, so the badge is always dated. `/api/data-status`
 * is `no-store` and is the authoritative view.
 */

/** One row per stock, its newest run. Use as `FROM ${LATEST_RECONCILIATION} r`. */
export const LATEST_RECONCILIATION = `(SELECT DISTINCT ON (stock_id) *
     FROM reconciliation_runs
    ORDER BY stock_id, run_at DESC, id DESC)`

export interface ReconciliationSummary {
  /** `PASSED` or `FAILED` today; served as stored, never mapped. */
  readonly status: string
  /** ISO 8601 UTC instant of the run. */
  readonly runAt: string
}

const ISO = `'YYYY-MM-DD"T"HH24:MI:SS"Z"'`

export async function latestReconciliations(
  pool: pg.Pool, stockIds: readonly number[],
): Promise<Map<number, ReconciliationSummary>> {
  if (stockIds.length === 0) return new Map()
  const { rows } = await pool.query<{ stockId: number; status: string; runAt: string }>(
    `SELECT r.stock_id AS "stockId", r.status,
            to_char(r.run_at AT TIME ZONE 'UTC', ${ISO}) AS "runAt"
       FROM ${LATEST_RECONCILIATION} r
      WHERE r.stock_id = ANY($1::int[])`, [stockIds])
  return new Map(rows.map((r) => [r.stockId, { status: r.status, runAt: r.runAt }]))
}

/** Exactly the two fields — the divergence detail belongs to `/api/data-status`. */
export const RECONCILIATION_SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'runAt'],
  properties: { status: { type: 'string' }, runAt: { type: 'string' } },
} as const

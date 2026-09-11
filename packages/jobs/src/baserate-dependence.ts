import type pg from 'pg'
import {
  baseRateDependence, eligibleCandidates, horizonVerdict, publishableBaseRates,
  END_ABOVE_CELLS, FEATURE_VERSION, HORIZONS, TOUCH_CELLS,
  type BaseRateCandidate, type BaseRateDependence, type EndAboveFlags, type HorizonVerdict,
  type TouchFlags,
} from '@sahamz/core'
import { SELECT_OUTCOME_FLAGS } from './candidates.js'

/**
 * Base-rate dependence check (BACK-011). **PRE-REGISTERED — the measurement and the
 * rules R1–R5 are in `packages/core/src/baserate-dependence.ts`, committed before the
 * first run.** Read-only: it writes nothing and changes no published number (R1).
 *
 * THE POOL IS THE PUBLISHED ONE. Each stock is anchored to its own newest feature date,
 * exactly as `/api/stocks` and `/analysis` anchor it, and the pool is
 * `eligibleCandidates` at that date — the function `publishableBaseRates` calls. Every
 * surface's `p̂`, `n` and `n_eff` are then checked IDENTICAL to `publishableBaseRates`
 * before anything is measured, so this cannot be a measurement of a different number
 * from the one the product shows.
 */

type Flag = keyof TouchFlags | keyof EndAboveFlags

export interface SurfaceResult extends BaseRateDependence {
  readonly ticker: string
  readonly flag: Flag
  readonly metric: 'touch' | 'end_above'
  readonly asOf: string
}

export interface DependenceSummary {
  readonly surfaces: readonly SurfaceResult[]
  readonly verdicts: readonly HorizonVerdict[]
}

type OutcomeRow = { readonly stockId: number; readonly barIndex: number; readonly endDate: string } & TouchFlags & EndAboveFlags

const FLAGS: readonly { flag: Flag; metric: 'touch' | 'end_above' }[] = [
  ...TOUCH_CELLS.map((c) => ({ flag: c.flag as Flag, metric: 'touch' as const })),
  ...END_ABOVE_CELLS.map((c) => ({ flag: c.flag as Flag, metric: 'end_above' as const })),
]

export async function checkBaseRateDependence(
  pool: pg.Pool, options: { readonly log?: (m: string) => void } = {},
): Promise<DependenceSummary> {
  const log = options.log ?? (() => {})
  const { rows: stocks } = await pool.query<{ id: number; ticker: string }>(
    `SELECT id, ticker FROM stocks WHERE active AND status = 'OK' ORDER BY ticker`)
  const ids = stocks.map((s) => s.id)
  const { rows: asOfRows } = await pool.query<{ stockId: number; asOf: string }>(
    `SELECT stock_id AS "stockId", to_char(max(date), 'YYYY-MM-DD') AS "asOf"
       FROM features WHERE stock_id = ANY($1::int[]) AND feature_version = $2 GROUP BY stock_id`,
    [ids, FEATURE_VERSION])
  const asOfById = new Map(asOfRows.map((r) => [r.stockId, r.asOf]))

  const surfaces: SurfaceResult[] = []
  for (const horizon of HORIZONS) {
    const { rows } = await pool.query<OutcomeRow>(
      `SELECT f.stock_id AS "stockId", f.bar_index AS "barIndex",
              to_char(o.end_date, 'YYYY-MM-DD') AS "endDate", ${SELECT_OUTCOME_FLAGS}
         FROM features f
         JOIN outcomes o ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $2
        WHERE f.stock_id = ANY($1::int[]) AND f.feature_version = $3
        ORDER BY f.stock_id, f.bar_index`,
      [ids, horizon, FEATURE_VERSION])
    log(`  H=${horizon}: ${rows.length} outcome rows`)

    for (const stock of stocks) {
      const asOf = asOfById.get(stock.id)
      if (asOf === undefined) continue
      const candidates: BaseRateCandidate[] = rows.filter((r) => r.stockId === stock.id)
        .map((r) => ({ barIndex: Number(r.barIndex), endDate: r.endDate, outcome: r }))
      const published = publishableBaseRates(candidates, asOf, horizon)
      const eligible = [...eligibleCandidates(candidates, asOf).eligible]
        .sort((a, b) => a.barIndex - b.barIndex)

      for (const { flag, metric } of FLAGS) {
        const result = baseRateDependence(eligible.map((c) => c.outcome[flag]), horizon)
        // R1: the number measured is the number published, to the last bit.
        if (result.pHat !== published.rates[flag] || result.n !== published.n || result.nEff !== published.nEff) {
          throw new Error(`BACK-011 R1: ${stock.ticker} H=${horizon} ${flag} does not match publishableBaseRates ` +
            `(p̂ ${result.pHat} vs ${published.rates[flag]}, n ${result.n} vs ${published.n})`)
        }
        surfaces.push({ ...result, ticker: stock.ticker, flag, metric, asOf })
      }
    }
  }

  const verdicts = HORIZONS.map((h) => horizonVerdict(h, surfaces.filter((s) => s.horizon === h)))
  return { surfaces, verdicts }
}

const f = (v: number | null, digits = 2): string => v === null ? '-' : v.toFixed(digits)
const yes = (v: boolean | null): string => v === null ? '-' : v ? 'YES' : 'no'

export function formatBaseRateDependence(summary: DependenceSummary): string {
  const lines = [
    'BASE-RATE DEPENDENCE — BACK-011, pre-registered, read-only, published whatever it says',
    '  published SE = √(p̂(1−p̂)/⌊N/H⌋) · bootstrap over disjoint blocks of H, 2H, 4H pool days',
    '  too narrow: SE(4H)/SE_pub − 1 > 2/√(2(G₄ − 1)) · a horizon is DECLARED when a majority of its',
    '  measurable surfaces are too narrow (R3). Nothing published changes in this task (R1).',
    '',
    '  horizon  surfaces  measurable  too narrow  beyond H  median SE(4H)/SE_pub  DECLARED',
  ]
  for (const v of summary.verdicts) {
    lines.push(`  H=${String(v.horizon).padEnd(6)}${String(v.surfaces).padStart(9)}${String(v.measurable).padStart(12)}` +
      `${String(v.tooNarrow).padStart(12)}${String(v.beyondH).padStart(10)}${f(v.medianUnderstatement).padStart(22)}` +
      `${(v.declared ? 'YES' : 'no').padStart(10)}`)
  }
  for (const metric of ['touch', 'end_above'] as const) {
    lines.push('', `  by metric — ${metric}`)
    for (const h of summary.verdicts.map((v) => v.horizon)) {
      const v = horizonVerdict(h, summary.surfaces.filter((s) => s.horizon === h && s.metric === metric))
      lines.push(`    H=${String(h).padEnd(4)} too narrow ${v.tooNarrow} of ${v.measurable}, median ${f(v.medianUnderstatement)}`)
    }
  }
  lines.push('', '  ticker  H   flag        n      nEff   p̂      SE(H)/SE_pub  SE(2H)/SE_pub  SE(4H)/SE_pub  noise  beyond  narrow')
  for (const s of summary.surfaces) {
    const vsPub = (i: number): string => s.points[i]!.se === null || s.sePublished === null || s.sePublished === 0
      ? '-' : f(s.points[i]!.se! / s.sePublished)
    lines.push(`  ${s.ticker.padEnd(7)}${String(s.horizon).padStart(2)}  ${s.flag.padEnd(10)}${String(s.n).padStart(6)}` +
      `${String(s.nEff).padStart(7)}  ${f(s.pHat, 3)}  ${vsPub(0).padStart(12)}  ${vsPub(1).padStart(13)}` +
      `  ${vsPub(2).padStart(13)}  ${f(s.noise).padStart(5)}  ${yes(s.dependenceBeyondH).padStart(6)}  ${yes(s.publishedTooNarrow).padStart(6)}`)
  }
  return lines.join('\n')
}

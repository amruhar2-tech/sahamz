import type pg from 'pg'
import {
  FEATURE_KEYS, episodeStatistics, findAnalogues, toFeatureVector,
  type AnalogueOutcome, type AnalogueSearchResult, type Candidate,
  type EpisodeStatistics, type FeatureVector,
} from '@sahamz/core'
import { FEATURE_VERSION } from './compute.js'

/**
 * Loads a same-stock candidate pool and runs the similarity search (HIST-003).
 *
 * The SQL pre-filters on `bar_index` and `end_date` purely so a 46-year history does not
 * cross the process boundary in full. It is an optimisation and nothing more —
 * `findAnalogues` re-asserts both conditions on everything it receives, so a mistake in
 * this WHERE clause can make the search slower or the pool smaller, but it cannot let a
 * leaking candidate through. That is deliberate: `BACK-001` runs the same core function
 * from the backtest, and a leak-critical predicate that lives only in SQL is one that
 * has to be written correctly twice.
 */

const COLUMNS: Record<(typeof FEATURE_KEYS)[number], string> = {
  fMomentum: 'f_momentum', fTrendMid: 'f_trend_mid', fTrendLong: 'f_trend_long',
  fTrendStruct: 'f_trend_struct', fRetShort: 'f_ret_short', fRetMid: 'f_ret_mid',
  fVolume: 'f_volume', fVolatility: 'f_volatility', fPos52w: 'f_pos_52w', fBbPos: 'f_bb_pos',
}

const SELECT_FEATURES = FEATURE_KEYS.map((k) => `f.${COLUMNS[k]} AS "${k}"`).join(', ')

type FeatureRowResult = Record<string, number> & {
  date: string; barIndex: number; endDate: string
  touchUp5?: boolean; endUp0?: boolean
}

const rowToCandidate = (r: FeatureRowResult): Candidate => ({
  date: r.date, endDate: r.endDate, barIndex: Number(r.barIndex),
  features: toFeatureVector(r as unknown as FeatureVector),
})

export interface AnalogueQuery {
  readonly ticker: string
  readonly queryDate: string
  readonly horizon: number
}

export interface AnalogueLookup extends AnalogueSearchResult {
  readonly ticker: string
  readonly queryDate: string
  readonly horizon: number
  readonly query: FeatureVector
  /** Candidates the SQL returned, before the core re-asserted the conditions. */
  readonly poolSize: number
  /**
   * Episode statistics for the returned analogues (HIST-004), on two outcomes.
   *
   * Two only, as a demonstration that the clustering runs on real data — `PROB-001`
   * owns the full horizon x target x metric surface. `touch` and `endAbove` are kept
   * apart here for the same reason they are kept apart everywhere: they answer
   * different questions and METHODOLOGY.md §5.1 forbids conflating them.
   */
  readonly touchUp5: EpisodeStatistics
  readonly endUp0: EpisodeStatistics
}

/** Returns null when the query date has no feature vector — not an empty result. */
export async function searchAnalogues(
  pool: pg.Pool, request: AnalogueQuery,
): Promise<AnalogueLookup | null> {
  const { rows: [stock] } = await pool.query<{ id: number }>(
    `SELECT id FROM stocks WHERE ticker = $1 AND active AND status = 'OK'`, [request.ticker])
  if (!stock) return null

  const { rows: [queryRow] } = await pool.query<FeatureRowResult>(
    `SELECT ${SELECT_FEATURES} FROM features f
      WHERE f.stock_id = $1 AND f.date = $2 AND f.feature_version = $3`,
    [stock.id, request.queryDate, FEATURE_VERSION])
  // A date with no feature row is not eligible for analysis at all. Returning an empty
  // analogue set instead would present "no similar days found" for what is really
  // "this date cannot be analysed" (METHODOLOGY.md §2 warm-up).
  if (!queryRow) return null

  const { rows } = await pool.query<FeatureRowResult>(
    `SELECT to_char(f.date,'YYYY-MM-DD') AS date, f.bar_index AS "barIndex",
            to_char(o.end_date,'YYYY-MM-DD') AS "endDate",
            o.touch_up5 AS "touchUp5", o.end_up0 AS "endUp0", ${SELECT_FEATURES}
       FROM features f
       JOIN outcomes o ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $3
      WHERE f.stock_id = $1 AND f.feature_version = $2
        AND f.bar_index >= 500
        AND o.end_date < $4::date
      ORDER BY f.date`,
    [stock.id, FEATURE_VERSION, request.horizon, request.queryDate])

  const result = findAnalogues(
    toFeatureVector(queryRow as unknown as FeatureVector),
    rows.map(rowToCandidate),
    request.queryDate,
  )

  // Clustered over the analogues the search RETURNED, not the whole pool.
  const byDate = new Map(rows.map((r) => [r.date, r]))
  const outcomesFor = (pick: (r: FeatureRowResult) => boolean): AnalogueOutcome[] =>
    result.analogues.map((a) => ({
      date: a.date, barIndex: a.barIndex, success: pick(byDate.get(a.date)!),
    }))

  return {
    ...result,
    touchUp5: episodeStatistics(outcomesFor((r) => r.touchUp5 === true), request.horizon),
    endUp0: episodeStatistics(outcomesFor((r) => r.endUp0 === true), request.horizon),
    ticker: request.ticker,
    queryDate: request.queryDate,
    horizon: request.horizon,
    query: toFeatureVector(queryRow as unknown as FeatureVector),
    poolSize: rows.length,
  }
}

export function formatAnalogues(lookup: AnalogueLookup): string {
  const lines = [
    `${lookup.ticker} ${lookup.queryDate} · H=${lookup.horizon} bars`,
    `  pool ${lookup.poolSize} eligible · n = ${lookup.n}` +
    (lookup.similarityMin === null ? '' : ` · weakest similarity ${(lookup.similarityMin * 100).toFixed(1)}%`),
  ]
  if (lookup.n === 0) {
    lines.push('  no analogue clears the similarity floor — reported as it is')
    return lines.join('\n')
  }
  lines.push('  nearest analogues:')
  for (const a of lookup.analogues.slice(0, 10)) {
    lines.push(`    ${a.date}  sim ${(a.similarity * 100).toFixed(1)}%  d ${a.distance.toFixed(4)}  window closed ${a.endDate}`)
  }
  if (lookup.n > 10) lines.push(`    … ${lookup.n - 10} more`)

  lines.push('  episodes (HIST-004) — every interval is computed on n_eff, never n:')
  for (const [label, stats] of [['touch +5%', lookup.touchUp5], ['end above 0%', lookup.endUp0]] as const) {
    const pct = (v: number | null) => v === null ? '  -  ' : `${(v * 100).toFixed(1)}%`
    lines.push(
      `    ${label.padEnd(13)} n ${String(stats.n).padStart(3)} · n_eff ${String(stats.nEff).padStart(3)}` +
      `   p̂ ${pct(stats.pHat)} episode-weighted   (${pct(stats.pHatDayWeighted)} day-weighted — not used)`)
  }
  const longest = [...lookup.touchUp5.episodes].sort((a, b) => b.days - a.days)[0]
  if (longest) {
    lines.push(`    longest episode ${longest.startDate} → ${longest.endDate}, ${longest.days} days, counted once`)
  }
  return lines.join('\n')
}

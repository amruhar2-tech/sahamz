import {
  FEATURE_KEYS, toFeatureVector,
  type EndAboveFlags, type EvidenceCandidate, type FeatureVector, type TouchFlags,
} from '@sahamz/core'

/**
 * The column mapping between the stored tables and the shapes `core` consumes — shared
 * by the live path (`analogues.ts`), the walk-forward harness (`backtest.ts`) and the
 * dashboard (`packages/api/src/stocks.ts`).
 *
 * It lives in `packages/db` rather than in `packages/jobs` because `API-003` needs the
 * same nine aliases and must not depend on the ingestion stack. Spelling them a second
 * time in the API is precisely the failure the next paragraph describes.
 *
 * WHAT IS SHARED HERE IS THE NAMING, NOT THE FILTERING. The two callers load different
 * things: live fetches one query date's pool, the backtest fetches a stock's whole
 * history once and walks it. Their `WHERE` clauses therefore differ and are written
 * separately. What must NOT differ is which database column answers which question —
 * `METHODOLOGY.md §5.1` forbids showing a touch number where an ending number is
 * implied, and the way that happens in practice is a rename on the way out of SQL. So
 * the nine outcome flags are selected under the names `core` already keys them by, in
 * one place, and neither caller gets to spell them itself.
 *
 * Conditions 2 and 4 are not here and are not in either caller's SQL as a guarantee:
 * they live in `findAnalogues`, which re-asserts them on everything it is handed.
 */

const COLUMNS: Record<(typeof FEATURE_KEYS)[number], string> = {
  fMomentum: 'f_momentum', fTrendMid: 'f_trend_mid', fTrendLong: 'f_trend_long',
  fTrendStruct: 'f_trend_struct', fRetShort: 'f_ret_short', fRetMid: 'f_ret_mid',
  fVolume: 'f_volume', fVolatility: 'f_volatility', fPos52w: 'f_pos_52w', fBbPos: 'f_bb_pos',
}

/** The ten features, aliased to the keys the distance metric indexes by. */
export const SELECT_FEATURES = FEATURE_KEYS.map((k) => `f.${COLUMNS[k]} AS "${k}"`).join(', ')

/**
 * The nine stored outcome flags, selected under the names `core` already uses for them.
 * Not renamed on the way through: a rename between the column and the question is
 * exactly where a touch number would get to wear an ending label (METHODOLOGY.md §5.1).
 */
export const SELECT_OUTCOME_FLAGS = [
  'o.touch_up5 AS "touchUp5"', 'o.touch_up10 AS "touchUp10"',
  'o.touch_dn5 AS "touchDn5"', 'o.touch_dn10 AS "touchDn10"',
  'o.end_up0 AS "endUp0"', 'o.end_up5 AS "endUp5"', 'o.end_up10 AS "endUp10"',
  'o.end_dn5 AS "endDn5"', 'o.end_dn10 AS "endDn10"',
].join(', ')

export type CandidateRow = Record<string, number> & {
  date: string; barIndex: number; endDate: string
} & TouchFlags & EndAboveFlags

/**
 * One row to one candidate, with its outcome attached rather than joined back later.
 *
 * `end_date` is read from the stored column and never re-derived — deriving "the bar H
 * steps ahead" at query time is where off-by-one leakage lives (`DATA_MODEL.md §4`).
 */
export const rowToCandidate = (r: CandidateRow): EvidenceCandidate => ({
  date: r.date,
  endDate: r.endDate,
  barIndex: Number(r.barIndex),
  features: toFeatureVector(r as unknown as FeatureVector),
  outcome: r,
})

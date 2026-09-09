import type pg from 'pg'
import {
  HORIZONS, analyseQuery, publishAnalysis, toFeatureVector,
  type AnalogueSearchResult, type BaseRates, type Edge, type FeatureVector,
  type Interval, type OutcomeFrequencies, type PublishedAnalysis,
} from '@sahamz/core'
import { FEATURE_VERSION } from './compute.js'
import {
  SELECT_FEATURES, SELECT_OUTCOME_FLAGS, rowToCandidate, type CandidateRow,
} from './candidates.js'

/**
 * Loads a same-stock candidate pool, runs the similarity search (HIST-003) and reports
 * outcome frequency over the whole target x metric surface for the horizon (PROB-001).
 *
 * The SQL pre-filters on `bar_index` and `end_date` purely so a 46-year history does not
 * cross the process boundary in full. It is an optimisation and nothing more —
 * `findAnalogues` re-asserts both conditions on everything it receives, so a mistake in
 * this WHERE clause can make the search slower or the pool smaller, but it cannot let a
 * leaking candidate through. That is deliberate: `BACK-001` runs the same core function
 * from the backtest, and a leak-critical predicate that lives only in SQL is one that
 * has to be written correctly twice.
 *
 * SEARCH AND CLUSTERING ARE `analyseQuery`, WHICH THE BACKTEST ALSO CALLS (BACK-001).
 * This file no longer sequences `findAnalogues` -> join -> `outcomeFrequencies` itself.
 * That sequence contains a join — analogue to outcome row — with a wrong answer
 * available, and writing it twice is how the two paths become *equivalent* instead of
 * identical (`ARCHITECTURE.md §2`). What is left here is SQL, the base rate, and
 * formatting. `packages/jobs/src/backtest.ts` differs from this file in exactly one
 * respect that matters: where the base rate comes from.
 *
 * THE HORIZON IS NOT A DISPLAY PARAMETER. It selects which `outcomes` row is joined, it
 * sets condition 4 through `end_date < q`, and it sets the episode gap. The four
 * horizons are therefore four separate searches over four different candidate pools, not
 * one search read four ways — see `searchAnalogueSurface`.
 */

/**
 * The `base_rates` view, selected under the flag names `core` keys `BaseRates` by, so a
 * cell reads its own base rate with `baseRates[cell.flag]` and there is no mapping table
 * between column and question to fall out of step (`METHODOLOGY.md §10`, `ADR-012`).
 *
 * This view spans ALL history. That is correct for display and a look-ahead leak inside
 * a walk-forward run — `BACK-004` asserts the backtest never reads it. This is the only
 * place in the repository that does.
 */
const SELECT_BASE_RATES = [
  // ::float8 and ::int are load-bearing. `avg(bool::int)` is NUMERIC and `count(*)` is
  // BIGINT, and node-postgres hands both back as STRINGS to avoid losing precision on
  // values a double cannot hold. Without the casts every base rate arrives as
  // "0.79257010696733159873"; JavaScript's `-` would coerce it and the arithmetic would
  // look right, while a string shipped in a field documented as a number. `edgeOf`
  // rejected it instead, which is what the range check is there for.
  'base_touch_up5::float8 AS "touchUp5"', 'base_touch_up10::float8 AS "touchUp10"',
  'base_touch_dn5::float8 AS "touchDn5"', 'base_touch_dn10::float8 AS "touchDn10"',
  'base_end_up0::float8 AS "endUp0"', 'base_end_up5::float8 AS "endUp5"',
  'base_end_up10::float8 AS "endUp10"', 'base_end_dn5::float8 AS "endDn5"',
  'base_end_dn10::float8 AS "endDn10"', 'n::int AS "n"',
].join(', ')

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
   * Episode-weighted outcome frequency for every target on both metrics (PROB-001),
   * each cell carrying its Wilson interval on `n_eff` (PROB-002).
   *
   * `touch` and `endAbove` are separate arrays with separate cell types and no merged
   * field between them, all the way from the stored column to here.
   *
   * THIS IS THE COMPUTATION, NOT THE PAYLOAD. It holds a probability at every `n_eff`,
   * including `n_eff = 1`. Anything that displays or serialises must read `published`
   * instead — `PROB-004` will need the ungated numbers to compute edge, which is why
   * both are here.
   */
  readonly frequencies: OutcomeFrequencies
  /**
   * The same surface after the evidence gate (PROB-003, `METHODOLOGY.md §7`). Below
   * `n_eff = 10` the probabilities, the intervals and the score are **absent** from
   * this object, so a consumer cannot render what it was never given.
   */
  readonly published: PublishedAnalysis
}

/** Returns null when the query date has no feature vector — not an empty result. */
export async function searchAnalogues(
  pool: pg.Pool, request: AnalogueQuery,
): Promise<AnalogueLookup | null> {
  const { rows: [stock] } = await pool.query<{ id: number }>(
    `SELECT id FROM stocks WHERE ticker = $1 AND active AND status = 'OK'`, [request.ticker])
  if (!stock) return null

  const { rows: [queryRow] } = await pool.query<CandidateRow>(
    `SELECT ${SELECT_FEATURES} FROM features f
      WHERE f.stock_id = $1 AND f.date = $2 AND f.feature_version = $3`,
    [stock.id, request.queryDate, FEATURE_VERSION])
  // A date with no feature row is not eligible for analysis at all. Returning an empty
  // analogue set instead would present "no similar days found" for what is really
  // "this date cannot be analysed" (METHODOLOGY.md §2 warm-up).
  if (!queryRow) return null

  const { rows } = await pool.query<CandidateRow>(
    `SELECT to_char(f.date,'YYYY-MM-DD') AS date, f.bar_index AS "barIndex",
            to_char(o.end_date,'YYYY-MM-DD') AS "endDate",
            ${SELECT_OUTCOME_FLAGS}, ${SELECT_FEATURES}
       FROM features f
       JOIN outcomes o ON o.stock_id = f.stock_id AND o.date = f.date AND o.horizon = $3
      WHERE f.stock_id = $1 AND f.feature_version = $2
        AND f.bar_index >= 500
        AND o.end_date < $4::date
      ORDER BY f.date`,
    [stock.id, FEATURE_VERSION, request.horizon, request.queryDate])

  // Search and clustering, in the ONE function the backtest also calls (BACK-001).
  // Clustered over the analogues the search RETURNED, not the whole pool, and the stored
  // outcome row travels in attached to its own candidate — which cell reads which flag
  // is `probability.ts`'s decision and is made once.
  const analysis = analyseQuery(
    toFeatureVector(queryRow as unknown as FeatureVector),
    rows.map(rowToCandidate),
    request.queryDate,
    request.horizon,
  )

  const { rows: [baseRateRow] } = await pool.query<BaseRates>(
    `SELECT ${SELECT_BASE_RATES} FROM base_rates WHERE stock_id = $1 AND horizon = $2`,
    [stock.id, request.horizon])
  if (!baseRateRow) {
    // ADR-012: a probability without its base rate is not publishable. Refusing is the
    // only honest response — the alternative is shipping the probability alone, which is
    // exactly the omission that ADR-012's four separate slots exist to prevent.
    throw new Error(
      `${request.ticker} H=${request.horizon}: no base_rates row. Run \`npm run compute\`, ` +
      `which refreshes the view (PROB-004).`)
  }

  return {
    ...analysis.search,
    frequencies: analysis.frequencies,
    published: publishAnalysis(analysis.frequencies, baseRateRow),
    ticker: request.ticker,
    queryDate: request.queryDate,
    horizon: request.horizon,
    query: toFeatureVector(queryRow as unknown as FeatureVector),
    poolSize: rows.length,
  }
}

export interface AnalogueSurface {
  readonly ticker: string
  readonly queryDate: string
  /** One entry per horizon, each its own search over its own candidate pool. */
  readonly byHorizon: readonly AnalogueLookup[]
}

/**
 * The full horizon x target x metric surface for one query date.
 *
 * Returns null on the same condition `searchAnalogues` does — an unanalysable date is
 * unanalysable at every horizon, so there is no partial surface to report.
 */
export async function searchAnalogueSurface(
  pool: pg.Pool, request: { ticker: string; queryDate: string; horizons?: readonly number[] },
): Promise<AnalogueSurface | null> {
  const byHorizon: AnalogueLookup[] = []
  for (const horizon of request.horizons ?? HORIZONS) {
    const lookup = await searchAnalogues(pool, { ...request, horizon })
    if (!lookup) return null
    byHorizon.push(lookup)
  }
  return { ticker: request.ticker, queryDate: request.queryDate, byHorizon }
}

const pct = (v: number | null): string => (v === null ? '   -  ' : `${(v * 100).toFixed(1)}%`.padStart(6))
const target = (v: number): string => `${v > 0 ? '+' : ''}${(v * 100).toFixed(0)}%`
/**
 * A probability is never printed without its interval — `README.md` rule 2, and the
 * reason `PROB-002` exists. There is no format here that omits it.
 */
const ci = (interval: Interval | null): string =>
  interval === null ? 'no interval — no episodes' : `95% CI ${pct(interval.low)}–${pct(interval.high)}`
/**
 * `ADR-012`: this number is allowed to be bad and is not allowed to be hidden. It is
 * printed next to every probability, with its interval, including when it is negative
 * and including when the interval straddles zero.
 */
const edgeOf = (edge: Edge): string =>
  `base ${pct(edge.baseRate)}  edge ${(edge.value >= 0 ? '+' : '')}${(edge.value * 100).toFixed(1)}pp` +
  ` [${(edge.ci.low * 100).toFixed(1)}, ${(edge.ci.high * 100).toFixed(1)}]`

/**
 * The frequency block for one horizon, rendered FROM THE GATED PAYLOAD.
 *
 * It takes `PublishedAnalysis`, not `OutcomeFrequencies`, so below `n_eff = 10` there
 * is no probability in scope for it to print even by accident — which is the whole
 * point of `METHODOLOGY.md §7` and the reason suppression is not a formatting concern.
 *
 * Touch and ending are printed as two separate blocks under two separate headings, and
 * neither block is reachable from the other's loop. A reader who takes a number from
 * this output has already had to read which question it answers.
 *
 * No Indonesian badge strings here: `API.md §1` keeps display prose in the frontend
 * locale file, and this is a developer tool, not the product surface.
 */
function formatFrequencies(analysis: PublishedAnalysis): string[] {
  const lines = [
    `  outcome frequency — episode-weighted · n ${analysis.n} · n_eff ${analysis.nEff}` +
    ` · evidence ${analysis.evidence}`,
  ]
  if (analysis.evidence === 'INSUFFICIENT') {
    // §7: show the analogue count and stop. The numbers are not in this scope.
    lines.push(
      `    n_eff ${analysis.nEff} is below ${10} — probability, interval and score are` +
      ` SUPPRESSED, not hidden (METHODOLOGY.md §7)`,
      `    targets still on the surface: touch ${analysis.touch.map((c) => target(c.target)).join(' ')}` +
      ` · end_above ${analysis.endAbove.map((c) => target(c.target)).join(' ')}`)
    return lines
  }
  lines.push('    touch — reached the target at any point in the window')
  for (const cell of analysis.touch) {
    lines.push(`      ${target(cell.target).padStart(4)}  p̂ ${pct(cell.probability)}  ${ci(cell.ci)}  ${edgeOf(cell.edge)}`)
  }
  lines.push('    end_above — finished at or beyond the target on the closing bar')
  for (const cell of analysis.endAbove) {
    lines.push(`      ${target(cell.target).padStart(4)}  p̂ ${pct(cell.probability)}  ${ci(cell.ci)}  ${edgeOf(cell.edge)}`)
  }
  if (analysis.directionScore !== undefined) {
    // §6 defines the score on the 30-bar horizon only, so it appears only there rather
    // than four times with three of them meaning nothing.
    lines.push(`    direction score ${analysis.directionScore} / 100` +
               `  — end_up0 at H=30, shrunk by n_eff ${analysis.nEff}`)
  }
  return lines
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

  lines.push(...formatFrequencies(lookup.published))
  const longest = [...lookup.frequencies.touch[0]!.episodes].sort((a, b) => b.days - a.days)[0]
  if (longest) {
    lines.push(`    longest episode ${longest.startDate} → ${longest.endDate}, ${longest.days} days, counted once`)
  }
  return lines.join('\n')
}

/** The whole surface: the analogue set per horizon, then its frequency block. */
export function formatSurface(surface: AnalogueSurface): string {
  const lines = [`${surface.ticker} ${surface.queryDate} — horizon × target × metric (PROB-001)`, '']
  for (const lookup of surface.byHorizon) {
    lines.push(
      `  H=${String(lookup.horizon).padStart(2)} bars · pool ${lookup.poolSize} · n ${lookup.n}` +
      ` · n_eff ${lookup.published.nEff}` +
      (lookup.similarityMin === null ? '' : ` · weakest similarity ${(lookup.similarityMin * 100).toFixed(1)}%`),
    )
    if (lookup.n === 0) {
      lines.push('    no analogue clears the similarity floor — reported as it is', '')
      continue
    }
    lines.push(...formatFrequencies(lookup.published).map((l) => `  ${l}`), '')
  }
  return lines.join('\n')
}

import { findAnalogues, type AnalogueSearchResult, type Candidate, type FeatureVector, type SearchOptions } from './similarity.js'
import { outcomeFrequencies, type AnalogueDay, type EndAboveFlags, type OutcomeFrequencies, type TouchFlags } from './probability.js'

/**
 * The one path from a query date to its evidence (BACK-001).
 * docs/ARCHITECTURE.md §2: "the backtest and the live path run identical code. Not
 * *equivalent* code. The same function, differing only in the bars handed to it."
 *
 * WHY THIS FILE EXISTS AT ALL. Before it, the live job called `findAnalogues`, then
 * rebuilt the analogue days from a date map, then called `outcomeFrequencies` — three
 * steps and a join in between. A backtest that wrote those three steps again would be
 * *equivalent* code, and the join in the middle is the part with a wrong answer
 * available: pair an analogue with the wrong day's outcome row and every number
 * downstream is confident, well-formed and false. So the sequence is written once,
 * here, and both callers take it whole. `plans/current-plan.md` names the alternative
 * exactly: "a second copy of the candidate filter written for the backtest is the leak."
 *
 * WHAT IS NOT HERE, DELIBERATELY: the base rate, and therefore `publishAnalysis`. A
 * `QueryAnalysis` is the evidence — analogues, episodes, frequencies, intervals — and it
 * is complete without knowing what the unconditional frequency was. The live path reads
 * `base_rates` over all history; a walk-forward run must compute one point-in-time
 * (`BACK-004`), and `DATA_MODEL.md §8` calls using the view inside a run a look-ahead
 * leak. Those are different inputs to the same later function, so the shared path stops
 * before them rather than growing a parameter that decides which leak you get.
 *
 * NO FILTERING HAPPENS HERE EITHER. Conditions 2 and 4 (`METHODOLOGY.md §4`) live in
 * `findAnalogues` and nowhere else, and this function hands it everything it was given.
 * A caller that pre-filters in SQL is optimising; it cannot weaken the guarantee.
 */

/**
 * An eligible historical date carrying the outcome row that followed it.
 *
 * The outcome travels ATTACHED to the candidate rather than in a parallel structure the
 * caller joins later. That is the point: `Candidate` is what the search consumes and
 * `AnalogueDay` is what the clustering consumes, and every join between the two is an
 * opportunity to pair a date with another date's outcome. Here there is one join, in
 * one place, and it is checked.
 *
 * Structurally a `Candidate`, so `findAnalogues` takes it unchanged.
 */
export interface EvidenceCandidate extends Candidate {
  /** The stored `outcomes` row, unrenamed. `METHODOLOGY.md §5.1`. */
  readonly outcome: TouchFlags & EndAboveFlags
}

export interface QueryAnalysis {
  /** The date being asked about. Carried so a result can be identified on its own. */
  readonly queryDate: string
  readonly horizon: number
  readonly search: AnalogueSearchResult
  /** The selected analogues paired with their outcome rows. `search.n` of them. */
  readonly days: readonly AnalogueDay[]
  /** The full horizon × target × metric surface, each cell with its interval. */
  readonly frequencies: OutcomeFrequencies
}

/**
 * Analogue search and outcome frequency for one query date at one horizon.
 *
 * `horizon` must be the one the candidates' `endDate`s were computed under. The same H
 * governs condition 4 in the search, which `outcomes` row was joined to build the
 * candidate, and the episode gap in the clustering — so a mismatch produces episodes
 * that do not correspond to the windows the outcomes were measured over. There is no
 * way to check that from here, which is why the callers build one pool per horizon.
 */
export function analyseQuery(
  query: FeatureVector,
  candidates: readonly EvidenceCandidate[],
  queryDate: string,
  horizon: number,
  options: SearchOptions = {},
): QueryAnalysis {
  const byDate = new Map(candidates.map((c) => [c.date, c]))
  // A pool with two rows for one date silently collapses in the map above, and the
  // survivor's outcome would be pinned to the other row's analogue. The way to get one
  // is to pool across tickers — which METHODOLOGY.md §4 "Pool scope" forbids in v1 and
  // which would otherwise announce itself only as an implausibly large n.
  if (byDate.size !== candidates.length) {
    throw new Error(
      `analyseQuery: ${candidates.length} candidates but ${byDate.size} distinct dates — ` +
      `the pool is not a single stock's history (METHODOLOGY.md §4, "Pool scope")`,
    )
  }

  const search = findAnalogues(query, candidates, queryDate, options)

  const days: AnalogueDay[] = search.analogues.map((analogue) => {
    const candidate = byDate.get(analogue.date)
    // Unreachable while `findAnalogues` returns a subset of what it was handed, which
    // is its contract. Checked anyway: the alternative to throwing is a `!` assertion
    // that would pair the analogue with `undefined` and fail somewhere unrelated.
    if (!candidate) {
      throw new Error(`analyseQuery: analogue ${analogue.date} is not in the candidate pool`)
    }
    return { date: analogue.date, barIndex: analogue.barIndex, outcome: candidate.outcome }
  })

  return { queryDate, horizon, search, days, frequencies: outcomeFrequencies(days, horizon) }
}

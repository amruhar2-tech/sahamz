/**
 * Episode clustering and effective sample size (HIST-004).
 * docs/METHODOLOGY.md §5.2, ADR-007 — the most consequential decision in this project.
 *
 * WHY THIS EXISTS. Thirty-day forward windows starting on consecutive days share 29 of
 * their 30 days. They are not independent observations, and treating them as though they
 * were makes every confidence interval in the product roughly √H times too narrow. That
 * is not a rounding error: it is the difference between "somewhere between a coin flip
 * and quite likely" and "confidently better than even", from identical data.
 *
 * Almost every retail tool in this category reports the raw day count. It is why their
 * confidence numbers cannot be trusted, and correcting it is the reason this product's
 * intervals are visibly wider than its competitors'.
 *
 * TWO WAYS TO GET THIS WRONG, both of which produce output that looks entirely sane:
 *
 *   1. Measure the gap in CALENDAR DAYS. The rule is "> H trading bars". Thirty trading
 *      bars is about forty-two calendar days, so a calendar-day threshold of 30 splits
 *      episodes that belong together, inflates n_eff, and narrows every interval — the
 *      exact failure this module exists to prevent, arrived at by a different route.
 *   2. Weight p̂ by day instead of by episode. A single 40-day cluster would then
 *      outvote eight isolated episodes, and the number reported would be dominated by
 *      whichever period happened to produce the longest run of matches.
 */

/** One analogue day with the outcome that actually followed it. */
export interface AnalogueOutcome {
  readonly date: string
  /** 1-based ordinal in the stock's bar history. The gap is measured in THESE. */
  readonly barIndex: number
  /** Did the outcome in question occur. Which outcome is the caller's choice (PROB-001). */
  readonly success: boolean
}

/**
 * A run of analogue days close enough together to be one market event.
 *
 * `startDate`/`endDate` are the FIRST AND LAST ANALOGUE DATES in the cluster — not
 * outcome-window closes. `Analogue.endDate` in similarity.ts means the other thing;
 * the two are deliberately different fields on deliberately different types.
 */
export interface Episode {
  readonly startDate: string
  readonly endDate: string
  /** Matching days in this episode. Sums to n across all episodes. */
  readonly days: number
  readonly successes: number
  /** successes / days. This is what gets averaged — one vote per episode. */
  readonly successRate: number
  readonly dates: readonly string[]
}

export interface EpisodeStatistics {
  readonly episodes: readonly Episode[]
  /** n — matching days. Shown next to nEff because the gap between them is informative. */
  readonly n: number
  /** n_eff — independent episodes. EVERY confidence interval uses this, never n. */
  readonly nEff: number
  /** Episode-weighted point estimate. `null` when there is nothing to estimate from. */
  readonly pHat: number | null
  /**
   * The day-weighted rate, which is what a naive implementation reports.
   *
   * Carried NOT because anything may use it as a probability — nothing may — but so the
   * two can be compared in tests and on `/methodology`. A number you can see is a number
   * that cannot be reintroduced by accident.
   */
  readonly pHatDayWeighted: number | null
}

/**
 * Groups analogue days into episodes: a new one starts when the gap from the previous
 * analogue EXCEEDS `horizon` trading bars.
 *
 * Note the boundary is `>`, not `>=`, and that is the doc's rule followed exactly. At a
 * gap of precisely H the outcome windows no longer overlap — day `d`'s window ends at
 * `d+H`, and day `d+H`'s window starts at `d+H+1` — so those two days are arguably
 * independent and `>` merges them anyway. The error is in the conservative direction:
 * it produces fewer episodes, a smaller n_eff, and a WIDER interval. Erring toward
 * claiming less is the only acceptable direction here.
 *
 * Input need not be sorted; it is sorted by bar index, which is the only ordering that
 * means anything for a gap in trading bars.
 */
export function clusterEpisodes(
  analogues: readonly AnalogueOutcome[], horizon: number,
): Episode[] {
  if (analogues.length === 0) return []
  if (!Number.isFinite(horizon) || horizon < 0) {
    throw new Error(`clusterEpisodes: horizon must be a non-negative number, got ${horizon}`)
  }

  const sorted = [...analogues].sort((a, b) => a.barIndex - b.barIndex)
  const episodes: Episode[] = []
  let current: AnalogueOutcome[] = [sorted[0]!]

  for (let i = 1; i < sorted.length; i++) {
    const previous = sorted[i - 1]!
    const day = sorted[i]!
    // TRADING BARS. Never Date arithmetic — see the header.
    const gap = day.barIndex - previous.barIndex
    if (gap > horizon) {
      episodes.push(toEpisode(current))
      current = []
    }
    current.push(day)
  }
  episodes.push(toEpisode(current))
  return episodes
}

function toEpisode(days: readonly AnalogueOutcome[]): Episode {
  const successes = days.reduce((total, d) => total + (d.success ? 1 : 0), 0)
  return {
    startDate: days[0]!.date,
    endDate: days[days.length - 1]!.date,
    days: days.length,
    successes,
    successRate: successes / days.length,
    dates: days.map((d) => d.date),
  }
}

/**
 * Episode-weighted outcome frequency and effective sample size.
 *
 * `p̂ = mean over episodes of that episode's success rate` — one vote per independent
 * event, not one per correlated day. `n_eff` is the episode count and is what every
 * interval in the product is computed on (`PROB-002`).
 */
export function episodeStatistics(
  analogues: readonly AnalogueOutcome[], horizon: number,
): EpisodeStatistics {
  const episodes = clusterEpisodes(analogues, horizon)
  const n = analogues.length
  if (episodes.length === 0) {
    // No evidence is reported as no evidence. Not 0, not 0.5 — those are claims.
    return { episodes, n: 0, nEff: 0, pHat: null, pHatDayWeighted: null }
  }
  const pHat = episodes.reduce((total, e) => total + e.successRate, 0) / episodes.length
  const successes = analogues.reduce((total, a) => total + (a.success ? 1 : 0), 0)
  return { episodes, n, nEff: episodes.length, pHat, pHatDayWeighted: successes / n }
}

import { describe, expect, it } from 'vitest'
import { clusterEpisodes, episodeStatistics, type AnalogueOutcome } from './episodes.js'

const day = (date: string, barIndex: number, success = false): AnalogueOutcome =>
  ({ date, barIndex, success })

describe("the doc's worked example (METHODOLOGY.md §5.2)", () => {
  // The exact figure printed in the methodology, reproduced rather than paraphrased.
  //   2019-03-04, 2019-03-05, 2019-03-06 | 2021-11-18, 2021-11-19 | 2023-06-02
  //   H = 30 bars,  n = 6 matching days  ->  n_eff = 3 episodes
  // Bar indices are consecutive within each run and far apart between them, which is
  // what the dates in the figure describe.
  const analogues = [
    day('2019-03-04', 4820), day('2019-03-05', 4821), day('2019-03-06', 4822),
    day('2021-11-18', 5497), day('2021-11-19', 5498),
    day('2023-06-02', 5885),
  ]

  it('reproduces n = 6, n_eff = 3 exactly', () => {
    const stats = episodeStatistics(analogues, 30)
    expect(stats.n).toBe(6)
    expect(stats.nEff).toBe(3)
  })

  it('splits into the three episodes the figure draws', () => {
    const episodes = clusterEpisodes(analogues, 30)
    expect(episodes.map((e) => [e.startDate, e.endDate, e.days])).toEqual([
      ['2019-03-04', '2019-03-06', 3],
      ['2021-11-18', '2021-11-19', 2],
      ['2023-06-02', '2023-06-02', 1],
    ])
    expect(episodes.reduce((t, e) => t + e.days, 0)).toBe(6)
  })
})

describe('the gap is measured in TRADING BARS, not calendar days', () => {
  it('keeps one episode together across a gap that exceeds 30 CALENDAR days', () => {
    // 30 trading bars is roughly 42 calendar days. These two analogues are 25 trading
    // bars apart — one episode — but 37 calendar days apart. An implementation that
    // subtracted dates would split them, invent a second episode, and narrow the
    // interval. This is the failure ADR-007 exists to prevent, reached sideways.
    const analogues = [day('2020-01-02', 1000), day('2020-02-08', 1025)]
    expect(clusterEpisodes(analogues, 30)).toHaveLength(1)

    const calendarGap = (Date.parse('2020-02-08') - Date.parse('2020-01-02')) / 86_400_000
    expect(calendarGap).toBeGreaterThan(30)          // a date-based rule would split here
  })

  it('splits on a bar gap that is small in calendar terms only if bars say so', () => {
    // 31 bars apart -> two episodes, regardless of how the dates happen to read.
    expect(clusterEpisodes([day('2020-01-02', 1000), day('2020-01-03', 1031)], 30)).toHaveLength(2)
  })
})

describe('clustering rules', () => {
  it('collapses consecutive dates into one episode', () => {
    const run = Array.from({ length: 40 }, (_, i) => day(`d${i}`, 500 + i))
    const episodes = clusterEpisodes(run, 30)
    expect(episodes).toHaveLength(1)
    expect(episodes[0]!.days).toBe(40)
  })

  it('starts a new episode when the gap EXCEEDS H, not when it reaches H', () => {
    // The doc's boundary is `> H`. At exactly H the days stay merged — conservative,
    // giving a smaller n_eff and a WIDER interval, which is the safe direction.
    expect(clusterEpisodes([day('a', 100), day('b', 130)], 30)).toHaveLength(1)
    expect(clusterEpisodes([day('a', 100), day('b', 131)], 30)).toHaveLength(2)
  })

  it('n_eff <= n always, across many shapes', () => {
    let seed = 99
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
    for (let trial = 0; trial < 200; trial++) {
      const count = 1 + Math.floor(rnd() * 60)
      let bar = 500
      const analogues = Array.from({ length: count }, (_, i) => {
        bar += 1 + Math.floor(rnd() * 90)
        return day(`d${i}`, bar, rnd() > 0.5)
      })
      const horizon = [7, 14, 30, 60][Math.floor(rnd() * 4)]!
      const stats = episodeStatistics(analogues, horizon)
      expect(stats.nEff).toBeLessThanOrEqual(stats.n)
      expect(stats.nEff).toBeGreaterThanOrEqual(1)
      expect(stats.episodes.reduce((t, e) => t + e.days, 0)).toBe(stats.n)
    }
  })

  it('sorts by bar index, so input order cannot change the answer', () => {
    const analogues = [day('c', 600), day('a', 500), day('b', 520)]
    const episodes = clusterEpisodes(analogues, 30)
    expect(episodes.map((e) => e.dates)).toEqual([['a', 'b'], ['c']])
    expect(clusterEpisodes([...analogues].reverse(), 30)).toEqual(episodes)
  })

  it('handles the degenerate inputs without inventing anything', () => {
    expect(clusterEpisodes([], 30)).toEqual([])
    expect(clusterEpisodes([day('a', 500)], 30)).toHaveLength(1)
    const empty = episodeStatistics([], 30)
    expect(empty).toEqual({ episodes: [], n: 0, nEff: 0, pHat: null, pHatDayWeighted: null })
    expect(() => clusterEpisodes([day('a', 1)], -1)).toThrow(/non-negative/)
  })
})

describe('p̂ is episode-weighted, not day-weighted', () => {
  it('gives one long cluster the same vote as one isolated day', () => {
    // Episode 1: 40 consecutive days, ALL successes. Episode 2: one day, a failure.
    // Day-weighted  -> 40/41 = 0.9756, dominated by a single market event.
    // Episode-weighted -> mean(1.0, 0.0) = 0.5, which is what two events actually said.
    const analogues = [
      ...Array.from({ length: 40 }, (_, i) => day(`hit${i}`, 500 + i, true)),
      day('miss', 900, false),
    ]
    const stats = episodeStatistics(analogues, 30)
    expect(stats.nEff).toBe(2)
    expect(stats.pHat).toBe(0.5)
    expect(stats.pHatDayWeighted).toBeCloseTo(40 / 41, 12)
    expect(stats.pHat).not.toBe(stats.pHatDayWeighted)
  })

  it('averages partial episode rates, not raw counts', () => {
    // Episode A: 4 days, 1 success -> 0.25. Episode B: 2 days, 2 successes -> 1.0.
    // Episode-weighted -> 0.625. Day-weighted -> 3/6 = 0.5. Different numbers.
    const analogues = [
      day('a0', 500, true), day('a1', 501, false), day('a2', 502, false), day('a3', 503, false),
      day('b0', 700, true), day('b1', 701, true),
    ]
    const stats = episodeStatistics(analogues, 30)
    expect(stats.episodes.map((e) => e.successRate)).toEqual([0.25, 1])
    expect(stats.pHat).toBe(0.625)
    expect(stats.pHatDayWeighted).toBe(0.5)
  })

  it('agrees with the day-weighted rate only when every episode is one day', () => {
    const isolated = Array.from({ length: 10 }, (_, i) => day(`d${i}`, 500 + i * 100, i < 6))
    const stats = episodeStatistics(isolated, 30)
    expect(stats.nEff).toBe(10)
    expect(stats.pHat).toBeCloseTo(0.6, 12)
    expect(stats.pHatDayWeighted).toBeCloseTo(0.6, 12)
  })

  it('stays inside [0,1] and reports the extremes honestly', () => {
    const allHit = Array.from({ length: 5 }, (_, i) => day(`d${i}`, 500 + i * 100, true))
    expect(episodeStatistics(allHit, 30).pHat).toBe(1)
    const allMiss = allHit.map((d) => ({ ...d, success: false }))
    expect(episodeStatistics(allMiss, 30).pHat).toBe(0)
  })
})

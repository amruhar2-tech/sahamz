import { describe, expect, it } from 'vitest'
import { mulberry32 } from './benchmarks.js'
import { EVIDENCE_PUBLISH_MIN } from './evidence.js'
import { Z_95 } from './wilson.js'
import {
  blockLengthOf, clusterBootstrap, edgeClusters, edgeInterval, naiveEdgeInterval,
  tradingDayIndex, EDGE_CI_LEVEL, EDGE_CI_MIN_CLUSTERS, EDGE_CI_REPLICATES,
  EDGE_CI_SENSITIVITY_MULTIPLIERS, type EdgeCluster, type EdgeObservation,
} from './edgeinterval.js'

/**
 * BACK-010. The interval around a backtest's mean edge.
 *
 * The property that matters is the one `§5.2` is about: an interval built as if
 * correlated rows were independent is too narrow, and the product has already caught
 * that error twice. So the central tests build data whose dependence is KNOWN — edges
 * constant inside a block — and show the naive interval collapsing while the clustered
 * one does not, and a coverage simulation shows the difference as what it means: how
 * often the interval contains the truth.
 */

const obs = (dayIndex: number, edge: number, horizon = 10, ticker = 'AAA'): EdgeObservation =>
  ({ dayIndex, edge, horizon, ticker })

/** `blocks` blocks of `perBlock` consecutive days; every day in a block shares one edge. */
function blockCorrelated(blocks: number, perBlock: number, seed: number, horizon = perBlock): EdgeObservation[] {
  const next = mulberry32(seed)
  const out: EdgeObservation[] = []
  for (let b = 0; b < blocks; b++) {
    const edge = next() - 0.5
    for (let d = 0; d < perBlock; d++) out.push(obs(b * perBlock + d, edge, horizon))
  }
  return out
}

describe('the pre-registration is pinned (R6)', () => {
  it('fixes the constants that were committed before the run', () => {
    // Changing any of these after seeing a result is the search G3 exists to catch.
    // A change must turn this red and be explained, not slip through.
    expect(EDGE_CI_REPLICATES).toBe(10_000)
    expect(EDGE_CI_LEVEL).toBe(0.95)
    expect(EDGE_CI_SENSITIVITY_MULTIPLIERS).toEqual([2, 4])
  })

  it('reuses METHODOLOGY.md §7 for the gate rather than inventing a threshold', () => {
    expect(EDGE_CI_MIN_CLUSTERS).toBe(EVIDENCE_PUBLISH_MIN)
    expect(EDGE_CI_MIN_CLUSTERS).toBe(10)
  })
})

describe('the time axis', () => {
  it('maps a date to its position', () => {
    const at = tradingDayIndex(['2020-01-02', '2020-01-03', '2020-01-06'])
    expect(at('2020-01-02')).toBe(0)
    expect(at('2020-01-06')).toBe(2)
  })

  it('refuses a date that is not on the axis instead of rounding it', () => {
    const at = tradingDayIndex(['2020-01-02', '2020-01-03'])
    expect(() => at('2020-01-04')).toThrow(/not on the time axis/)
  })

  it('refuses an axis that is not ascending and unique', () => {
    expect(() => tradingDayIndex(['2020-01-03', '2020-01-02'])).toThrow(/ascending and unique/)
    expect(() => tradingDayIndex(['2020-01-02', '2020-01-02'])).toThrow(/ascending and unique/)
  })
})

describe('blocks — the ADR-020 unit', () => {
  it('uses the longest horizon in a pooled partition', () => {
    // A 60-bar window at t overlaps every 7-bar prediction inside it.
    expect(blockLengthOf([obs(0, 0, 7), obs(1, 0, 60), obs(2, 0, 30)])).toBe(60)
    expect(blockLengthOf([obs(0, 0, 14)])).toBe(14)
    expect(() => blockLengthOf([])).toThrow(/no observations/)
    expect(() => blockLengthOf([obs(0, 0, 0)])).toThrow(/positive integer/)
  })

  it('cuts disjoint blocks at floor(dayIndex / L)', () => {
    const clusters = edgeClusters([obs(0, 0.25), obs(9, 0.25), obs(10, 0.5), obs(29, 0.5), obs(30, 1)], 10, 'calendar')
    expect(clusters.map((c) => [c.block, c.count, c.sum])).toEqual([[0, 2, 0.5], [1, 1, 0.5], [2, 1, 0.5], [3, 1, 1]])
  })

  it('keeps co-moving tickers in ONE block under the calendar scheme (§11.3)', () => {
    const rows = [obs(3, 0.25, 10, 'AAA'), obs(4, 0.5, 10, 'BBB'), obs(12, 0.125, 10, 'AAA')]
    const calendar = edgeClusters(rows, 10, 'calendar')
    expect(calendar).toEqual([
      { block: 0, ticker: null, sum: 0.75, count: 2 },
      { block: 1, ticker: null, sum: 0.125, count: 1 },
    ])
    const perTicker = edgeClusters(rows, 10, 'ticker')
    expect(perTicker.map((c) => [c.block, c.ticker])).toEqual([[0, 'AAA'], [0, 'BBB'], [1, 'AAA']])
  })

  it('orders clusters by the data, not by arrival', () => {
    const rows = [obs(25, 0.5, 10, 'BBB'), obs(3, 0.25, 10, 'AAA'), obs(21, 0.125, 10, 'AAA')]
    expect(edgeClusters(rows, 10, 'ticker')).toEqual(edgeClusters([...rows].reverse(), 10, 'ticker'))
  })

  it('refuses what it cannot place', () => {
    expect(() => edgeClusters([obs(0, Number.NaN)], 10, 'calendar')).toThrow(/finite/)
    expect(() => edgeClusters([obs(-1, 0)], 10, 'calendar')).toThrow(/non-negative/)
    expect(() => edgeClusters([obs(0, 0)], 0, 'calendar')).toThrow(/positive integer/)
  })
})

describe('the naive interval — computed only to be compared against', () => {
  it('is mean ± 1.96 · s / √N, written out by hand', () => {
    // mean 0; s² = 4 · 0.0625 / 3; se = √(s² / 4).
    const se = Math.sqrt((4 * 0.0625) / 3 / 4)
    const naive = naiveEdgeInterval([0.25, -0.25, 0.25, -0.25])
    expect(naive.se).toBeCloseTo(se, 15)
    expect(naive.low).toBeCloseTo(-Z_95 * se, 15)
    expect(naive.high).toBeCloseTo(Z_95 * se, 15)
  })

  it('refuses a single observation', () => {
    expect(() => naiveEdgeInterval([0.5])).toThrow(/two observations/)
  })
})

describe('the cluster bootstrap', () => {
  const same: EdgeCluster[] = [1, 2, 4, 8].map((count, block) => ({ block, ticker: null, sum: 0.25 * count, count }))

  it('collapses to the mean when every block says the same thing', () => {
    const b = clusterBootstrap(same, 0, 200)
    expect(b.low).toBe(0.25)
    expect(b.high).toBe(0.25)
    expect(b.se).toBe(0)
  })

  it('is reproducible from the seed, and the seed matters', () => {
    const clusters = edgeClusters(blockCorrelated(30, 5, 11), 5, 'calendar')
    expect(clusterBootstrap(clusters, 0, 500)).toEqual(clusterBootstrap(clusters, 0, 500))
    expect(clusterBootstrap(clusters, 1, 500)).not.toEqual(clusterBootstrap(clusters, 0, 500))
  })

  it('pins the draw order and the nearest-rank percentile convention', () => {
    // The stored numbers depend on both, so they are a reproducibility contract. At 40
    // replicates and 95%, tail = round(40 · 0.05 / 2) = 1: the 2nd smallest and 2nd largest.
    const clusters = edgeClusters(blockCorrelated(12, 3, 5), 3, 'calendar')
    const next = mulberry32(7)
    const stats: number[] = []
    for (let r = 0; r < 40; r++) {
      let sum = 0, count = 0
      for (let i = 0; i < clusters.length; i++) {
        const c = clusters[Math.floor(next() * clusters.length)]!
        sum += c.sum; count += c.count
      }
      stats.push(sum / count)
    }
    stats.sort((a, b) => a - b)
    const b = clusterBootstrap(clusters, 7, 40)
    expect(b.low).toBe(stats[1])
    expect(b.high).toBe(stats[38])
  })

  it('refuses what it cannot compute', () => {
    expect(() => clusterBootstrap([], 0)).toThrow(/no clusters/)
    expect(() => clusterBootstrap(same, 0.5)).toThrow(/seed/)
    expect(() => clusterBootstrap(same, 0, 10)).toThrow(/cannot resolve/)
  })
})

describe('the n versus n_eff error, one level up — the reason this task exists', () => {
  it('is √(rows per block) wider than the naive interval when rows inside a block are identical', () => {
    // 60 blocks × 10 identical days: 600 rows, 60 independent facts. The honest SE is the
    // naive one times √10 ≈ 3.16.
    const r = edgeInterval(blockCorrelated(60, 10, 3), 0, 2000)
    expect(r.clusters).toBe(60)
    expect(r.widthRatio!).toBeGreaterThan(2.6)
    expect(r.widthRatio!).toBeLessThan(3.8)
  })

  it('collapses to the naive interval if each day is treated as its own unit — the regression', () => {
    const rows = blockCorrelated(60, 10, 3)
    const perDay = clusterBootstrap(edgeClusters(rows, 1, 'calendar'), 0, 2000)
    const naive = naiveEdgeInterval(rows.map((o) => o.edge))
    const ratio = (perDay.high - perDay.low) / (naive.high - naive.low)
    expect(ratio).toBeGreaterThan(0.85)
    expect(ratio).toBeLessThan(1.15)
    // ... and the procedure does NOT do that: it blocks on the horizon.
    expect(edgeInterval(rows, 0, 2000).widthRatio!).toBeGreaterThan(2.6)
  })

  it('covers the truth about 95% of the time where the naive interval does not', () => {
    // 300 datasets of 40 blocks × 5 identical days, true mean edge exactly 0. The naive
    // interval is √5 too narrow, so it should contain 0 only ~62% of the time.
    const data = mulberry32(2026)
    let clustered = 0, naive = 0
    const trials = 300
    for (let t = 0; t < trials; t++) {
      const rows: EdgeObservation[] = []
      for (let b = 0; b < 40; b++) {
        const edge = data() - 0.5
        for (let d = 0; d < 5; d++) rows.push(obs(b * 5 + d, edge, 5))
      }
      const r = edgeInterval(rows, t, 1000)
      if (r.containsZero) clustered++
      if (r.naive.low <= 0 && 0 <= r.naive.high) naive++
    }
    expect(clustered / trials).toBeGreaterThan(0.88)
    expect(naive / trials).toBeLessThan(0.75)
  })
})

describe('the gate (METHODOLOGY.md §7)', () => {
  it('publishes nothing on nine blocks', () => {
    const r = edgeInterval(blockCorrelated(9, 10, 4), 0, 200)
    expect(r.clusters).toBe(9)
    expect(r.interval).toBeNull()
    expect(r.se).toBeNull()
    expect(r.widthRatio).toBeNull()
    expect(r.containsZero).toBeNull()
    expect(r.containsMean).toBeNull()
    // The naive interval is still computed — it is what the report compares against.
    expect(r.naive.high).toBeGreaterThan(r.naive.low)
  })

  it('publishes on ten', () => {
    const r = edgeInterval(blockCorrelated(10, 10, 4), 0, 200)
    expect(r.clusters).toBe(10)
    expect(r.interval).not.toBeNull()
  })
})

describe('the dependence check (R3) — ADR-020 own "what would change the answer"', () => {
  it('stays quiet when dependence ends at the block', () => {
    const r = edgeInterval(blockCorrelated(160, 10, 21), 0, 2000)
    expect(r.sensitivity.map((s) => s.blockLength)).toEqual([20, 40])
    expect(r.sensitivity[1]!.clusters).toBe(40)
    expect(r.sensitivityNoise!).toBeCloseTo(2 / Math.sqrt(78), 12)
    expect(r.dependenceBeyondBlock).toBe(false)
  })

  it('fires when dependence runs four blocks long, and says by how much', () => {
    // Edges constant over 40-day runs while the horizon is 10: the ADR-020 unit splits
    // each run into four "independent" blocks, so SE(L) is about half the truth.
    const rows = blockCorrelated(40, 40, 21).map((o) => ({ ...o, horizon: 10 }))
    const r = edgeInterval(rows, 0, 2000)
    expect(r.blockLength).toBe(10)
    expect(r.sensitivityRatio!).toBeGreaterThan(1.6)
    expect(r.dependenceBeyondBlock).toBe(true)
  })

  it('cannot judge when the coarse blocks fall under the gate', () => {
    const r = edgeInterval(blockCorrelated(20, 10, 21), 0, 200)
    expect(r.sensitivity[1]!.clusters).toBe(5)
    expect(r.sensitivity[1]!.se).toBeNull()
    expect(r.dependenceBeyondBlock).toBeNull()
  })
})

describe('the ticker-independent variant (detail 3)', () => {
  it('is narrower when tickers move together — which is why it is not the stored one', () => {
    const one = blockCorrelated(80, 10, 8)
    const twin = [...one, ...one.map((o) => ({ ...o, ticker: 'BBB' }))]
    const r = edgeInterval(twin, 0, 2000)
    expect(r.clusters).toBe(80)
    expect(r.tickerIndependent.clusters).toBe(160)
    const ratio = r.se! / r.tickerIndependent.se!
    expect(ratio).toBeGreaterThan(1.2)
    expect(ratio).toBeLessThan(1.65)
  })
})

describe('what the report reads', () => {
  it('says whether the interval holds zero and its own point estimate', () => {
    const shifted = blockCorrelated(50, 10, 9).map((o) => ({ ...o, edge: o.edge + 2 }))
    const r = edgeInterval(shifted, 0, 500)
    expect(r.containsZero).toBe(false)
    expect(r.containsMean).toBe(true)
    expect(r.interval!.low).toBeLessThanOrEqual(r.mean)
    expect(r.mean).toBeLessThanOrEqual(r.interval!.high)
  })

  it('refuses a partition of one row', () => {
    expect(() => edgeInterval([obs(0, 0.5)], 0)).toThrow(/two observations/)
  })
})

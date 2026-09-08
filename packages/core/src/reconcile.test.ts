import { describe, expect, it } from 'vitest'
import { reconcile, seededRandom, selectSample, DEFAULT_TOLERANCES } from './reconcile.js'
import type { RawBar } from './types.js'

const bar = (date: string, close: number, over: Partial<RawBar> = {}): RawBar => ({
  date, open: close, high: close, low: close, close, volume: 1_000_000,
  divCash: 0, splitFactor: 1, providerAdjClose: close, ...over,
})

const days = (n: number, from = 2020): string[] =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(from, 0, 1) + i * 86_400_000)
    return d.toISOString().slice(0, 10)
  })

describe('seededRandom', () => {
  it('is deterministic for a given seed', () => {
    const a = seededRandom(42), b = seededRandom(42)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
  })

  it('differs between seeds', () => {
    expect(seededRandom(1)()).not.toBe(seededRandom(2)())
  })

  it('stays in [0,1)', () => {
    const r = seededRandom(7)
    for (let i = 0; i < 500; i++) {
      const v = r()
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
})

describe('selectSample (DATA-007)', () => {
  const all = days(1000)
  const cutoff = all[800]!

  it('includes every recent day', () => {
    const sample = selectSample(all, cutoff, 50)
    for (const d of all.slice(800)) expect(sample).toContain(d)
  })

  it('samples older history rather than taking all of it', () => {
    const sample = selectSample(all, cutoff, 50)
    expect(sample.filter((d) => d < cutoff).length).toBeLessThanOrEqual(50)
  })

  /**
   * The seed is fixed so runs a month apart compare the SAME historical dates. Without
   * that, a rising divergence rate could just mean the sample moved.
   */
  it('picks identical older dates across runs', () => {
    expect(selectSample(all, cutoff, 50)).toEqual(selectSample(all, cutoff, 50))
  })

  it('takes all older dates when there are fewer than the sample size', () => {
    expect(selectSample(all, all[10]!, 500)).toEqual(all)
  })

  it('returns dates sorted ascending', () => {
    const sample = selectSample(all, cutoff, 50)
    expect(sample).toEqual([...sample].sort())
  })
})

describe('reconcile (DATA-007)', () => {
  const dates = ['2026-01-02', '2026-01-05', '2026-01-06']
  const ours = dates.map((d, i) => bar(d, 100 + i))

  it('passes when both sources agree', () => {
    const r = reconcile('X', ours, dates.map((d, i) => bar(d, 100 + i)), dates)
    expect(r.status).toBe('PASSED')
    expect(r.divergences).toEqual([])
    expect(r.comparedDates).toBe(3)
  })

  it('tolerates sub-0.1% noise on close', () => {
    const theirs = dates.map((d, i) => bar(d, (100 + i) * 1.0005))
    expect(reconcile('X', ours, theirs, dates).closeDivergences).toBe(0)
  })

  it('catches a 1% close divergence', () => {
    const theirs = [bar('2026-01-02', 101), bar('2026-01-05', 101), bar('2026-01-06', 102)]
    const r = reconcile('X', ours, theirs, dates)
    expect(r.closeDivergences).toBeGreaterThan(0)
    expect(r.status).toBe('FAILED')
  })

  /**
   * An isolated bad bar is a fact about that bar, not about the feed. Tiingo has a
   * phantom 135.60 high for META on 2016-06-02 against a 118.93 close; disabling META's
   * entire 3,595-bar history over it would be wildly disproportionate.
   */
  it('records a single wild date as blocking WITHOUT condemning the whole ticker', () => {
    const many = days(400)
    const mine = many.map((d) => bar(d, 100))
    const theirs = many.map((d, i) => bar(d, i === 200 ? 130 : 100))
    const r = reconcile('X', mine, theirs, many)
    expect(r.blocking.length).toBeGreaterThan(0)   // the bar is flagged
    expect(r.status).toBe('PASSED')                // the feed is not condemned
  })

  it('DOES condemn the ticker when divergence is systematic', () => {
    const many = days(400)
    const mine = many.map((d) => bar(d, 100))
    // A constant-ratio offset across the whole series: a convention difference or a
    // wrong series, either way the feed cannot be trusted for this ticker.
    const theirs = many.map((d) => bar(d, 110))
    const r = reconcile('X', mine, theirs, many)
    expect(r.divergenceRate).toBe(1)
    expect(r.status).toBe('FAILED')
  })

  it('stays PASSED when the divergence rate is under the floor', () => {
    // 1 bad day in 400 = 0.25%, under the 0.5% rate limit, and under 5% in magnitude.
    const many = days(400)
    const mine = many.map((d) => bar(d, 100))
    const theirs = many.map((d, i) => bar(d, i === 200 ? 101 : 100))
    const r = reconcile('X', mine, theirs, many)
    expect(r.divergenceRate).toBeCloseTo(1 / 400, 6)
    expect(r.status).toBe('PASSED')
  })

  it('tolerates volume differing by 2% but not 10%', () => {
    const ok = dates.map((d, i) => bar(d, 100 + i, { volume: 1_015_000 }))
    expect(reconcile('X', ours, ok, dates).volumeDivergences).toBe(0)
    const bad = dates.map((d, i) => bar(d, 100 + i, { volume: 1_100_000 }))
    expect(reconcile('X', ours, bad, dates).volumeDivergences).toBe(3)
  })

  it('never lets a volume-only difference block', () => {
    const bad = dates.map((d, i) => bar(d, 100 + i, { volume: 5_000_000 }))
    expect(reconcile('X', ours, bad, dates).blocking).toEqual([])
  })

  /**
   * Comparing ABSOLUTE adjusted closes between vendors produces constant false alarms —
   * they anchor and round differently. Comparing the day-over-day RATIO isolates the
   * corporate-action handling, which is the thing worth checking.
   */
  it('ignores a constant offset in adjusted close, but catches a real adjustment difference', () => {
    const constantOffset = dates.map((d, i) => bar(d, 100 + i, { providerAdjClose: (100 + i) * 0.5 }))
    expect(reconcile('X', ours, constantOffset, dates)
      .divergences.filter((x) => x.field === 'adjustedRatio')).toEqual([])

    // A split handled on a different day: the ratio CHANGES where ours does not.
    const differentSplitDay = [
      bar('2026-01-02', 100, { providerAdjClose: 50 }),
      bar('2026-01-05', 101, { providerAdjClose: 101 }),   // ratio jumps 0.5 -> 1.0
      bar('2026-01-06', 102, { providerAdjClose: 102 }),
    ]
    expect(reconcile('X', ours, differentSplitDay, dates)
      .divergences.some((x) => x.field === 'adjustedRatio')).toBe(true)
  })

  it('skips dates the reference simply lacks, without calling them divergences', () => {
    const r = reconcile('X', ours, [bar('2026-01-02', 100)], dates)
    expect(r.comparedDates).toBe(1)
    expect(r.divergences).toEqual([])
  })

  /** Silence is not agreement. */
  it('reports SKIPPED, never PASSED, when nothing could be compared', () => {
    const r = reconcile('X', ours, [], dates)
    expect(r.status).toBe('SKIPPED')
    expect(r.comparedDates).toBe(0)
  })

  it('reports the worst divergence with its date and field', () => {
    const theirs = [bar('2026-01-02', 100), bar('2026-01-05', 110), bar('2026-01-06', 102)]
    const r = reconcile('X', ours, theirs, dates)
    expect(r.worst?.date).toBe('2026-01-05')
    expect(r.worst?.field).toBe('close')
  })

  it('honours custom tolerances', () => {
    const theirs = dates.map((d, i) => bar(d, (100 + i) * 1.02))
    const strict = reconcile('X', ours, theirs, dates, { ...DEFAULT_TOLERANCES, close: 0.05 })
    expect(strict.closeDivergences).toBe(0)
  })
})

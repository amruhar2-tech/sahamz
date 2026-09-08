import { describe, expect, it } from 'vitest'
import { BACKOFF_MS, perHour, TokenBucket, withRetry, type Clock } from './rate-limit.js'

/** Controllable clock: no test may wait on real time (DATA-001). */
function fakeClock(): Clock & { advance(ms: number): void; slept: number[] } {
  let t = 0
  const slept: number[] = []
  return {
    now: () => t,
    sleep: (ms) => { slept.push(ms); t += ms; return Promise.resolve() },
    advance: (ms) => { t += ms },
    slept,
  }
}

describe('TokenBucket (DATA-001)', () => {
  it('starts full and spends down', async () => {
    const clock = fakeClock()
    const bucket = new TokenBucket(3, 1 / 1000, clock)
    expect(bucket.available()).toBe(3)
    await bucket.acquire()
    await bucket.acquire()
    expect(bucket.available()).toBe(1)
  })

  it('refills over elapsed time, never past capacity', () => {
    const clock = fakeClock()
    const bucket = new TokenBucket(5, 1 / 1000, clock)   // 1 token/sec
    for (let i = 0; i < 5; i++) void bucket.acquire()
    clock.advance(3000)
    expect(bucket.available()).toBeCloseTo(3, 5)
    clock.advance(60_000)
    expect(bucket.available()).toBe(5)                    // capped
  })

  it('sleeps rather than exceeding the limit when empty', async () => {
    const clock = fakeClock()
    const bucket = new TokenBucket(1, 1 / 1000, clock)
    await bucket.acquire()
    await bucket.acquire()
    expect(clock.slept.length).toBe(1)
    expect(clock.slept[0]).toBeGreaterThan(0)
  })

  it('perHour(40) stays under the published 50/hour', async () => {
    const clock = fakeClock()
    const bucket = perHour(40, clock)
    for (let i = 0; i < 40; i++) await bucket.acquire()
    expect(clock.slept.length).toBe(0)          // 40 immediate
    await bucket.acquire()
    expect(clock.slept.length).toBe(1)          // the 41st waits
    // 41 requests take just over an hour/40 of throttling — comfortably under 50/hr.
    expect(clock.now()).toBeLessThan(3_600_000)
  })
})

describe('withRetry (DATA-001)', () => {
  it('returns immediately on success without sleeping', async () => {
    const clock = fakeClock()
    const result = await withRetry(() => Promise.resolve('ok'), () => true, clock)
    expect(result).toBe('ok')
    expect(clock.slept).toEqual([])
  })

  it('backs off 1s, 2s, 4s, 8s, 16s then gives up loudly', async () => {
    const clock = fakeClock()
    let calls = 0
    await expect(
      withRetry(() => { calls++; return Promise.reject(new Error('429')) }, () => true, clock),
    ).rejects.toThrow('429')
    expect(calls).toBe(BACKOFF_MS.length + 1)     // 6 attempts
    expect(clock.slept).toEqual([...BACKOFF_MS])
  })

  it('does not retry an error the caller says is not retryable', async () => {
    const clock = fakeClock()
    let calls = 0
    await expect(
      withRetry(() => { calls++; return Promise.reject(new Error('404')) }, () => false, clock),
    ).rejects.toThrow('404')
    expect(calls).toBe(1)
    expect(clock.slept).toEqual([])
  })

  it('recovers when a later attempt succeeds', async () => {
    const clock = fakeClock()
    const result = await withRetry(
      (attempt) => (attempt < 2 ? Promise.reject(new Error('flaky')) : Promise.resolve('recovered')),
      () => true, clock,
    )
    expect(result).toBe('recovered')
    expect(clock.slept).toEqual([1000, 2000])
  })
})

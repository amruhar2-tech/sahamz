import type { RawBar } from './types.js'

/**
 * Series anomaly detection (DATA-003). See docs/DATA_INTEGRITY.md §4.2.
 *
 * Distinct from validation. Validation asks "is this row structurally impossible?" and
 * rejects. This asks "is this row suspicious?" and flags — because real markets produce
 * extreme days, and the job is separating a real extreme from a data error, which
 * requires a human decision rather than a threshold.
 *
 * Only ONE condition blocks a run: a move so large it is almost certainly an unrecorded
 * split. Everything else is recorded for review and does not stop ingestion.
 */

export type AnomalyRule =
  | 'probable_unrecorded_split'
  | 'large_move'
  | 'zero_volume'
  | 'volume_spike'
  | 'flat_bar'
  | 'stale_repeat'

export type Severity = 'BLOCKING' | 'WARNING' | 'INFO'

export interface Anomaly {
  readonly rule: AnomalyRule
  readonly severity: Severity
  readonly date: string
  readonly detail: Record<string, unknown>
}

export interface AnomalyThresholds {
  /** |log return| above this with splitFactor=1 blocks the run. */
  readonly unrecordedSplitLogReturn: number
  /** |log return| above this with splitFactor=1 needs an acknowledgement. */
  readonly largeMoveLogReturn: number
  /** volume > this multiple of the 50-bar average is noted. */
  readonly volumeSpikeMultiple: number
  /** identical OHLCV repeated this many consecutive days is a frozen-feed signature. */
  readonly staleRepeatDays: number
}

export const DEFAULT_THRESHOLDS: AnomalyThresholds = {
  // A 40%+ single-day move on a mega-cap with no reported split is almost certainly a
  // missing corporate action, not a real day.
  unrecordedSplitLogReturn: 0.4,
  // 20-40% happens for real: NVDA and TSLA post earnings, March 2020. Flag, don't block.
  largeMoveLogReturn: 0.2,
  volumeSpikeMultiple: 20,
  staleRepeatDays: 3,
}

/** Bars must be ascending by date. */
export function detectAnomalies(
  bars: readonly RawBar[],
  thresholds: AnomalyThresholds = DEFAULT_THRESHOLDS,
): Anomaly[] {
  const found: Anomaly[] = []
  if (bars.length === 0) return found

  let repeatRun = 1

  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i]!
    const prev = i > 0 ? bars[i - 1]! : undefined

    if (prev !== undefined && prev.close > 0 && bar.close > 0) {
      // Compared on split-adjusted terms: a genuine 10:1 split is not a -90% day, and
      // flagging it as one would bury the real signal in false positives.
      const logReturn = Math.log((bar.close * bar.splitFactor) / prev.close)
      const magnitude = Math.abs(logReturn)

      if (bar.splitFactor === 1) {
        if (magnitude > thresholds.unrecordedSplitLogReturn) {
          found.push({
            rule: 'probable_unrecorded_split', severity: 'BLOCKING', date: bar.date,
            detail: { logReturn, pctChange: bar.close / prev.close - 1, prevClose: prev.close, close: bar.close },
          })
        } else if (magnitude > thresholds.largeMoveLogReturn) {
          found.push({
            rule: 'large_move', severity: 'WARNING', date: bar.date,
            detail: { logReturn, pctChange: bar.close / prev.close - 1 },
          })
        }
      }
    }

    if (bar.volume === 0) {
      found.push({ rule: 'zero_volume', severity: 'WARNING', date: bar.date, detail: {} })
    }

    if (bar.open === bar.high && bar.high === bar.low && bar.low === bar.close) {
      found.push({ rule: 'flat_bar', severity: 'INFO', date: bar.date, detail: { price: bar.close } })
    }

    // 50-bar trailing average volume, point-in-time — never looks forward.
    if (i >= 50) {
      let sum = 0
      for (let j = i - 50; j < i; j++) sum += bars[j]!.volume
      const avg = sum / 50
      if (avg > 0 && bar.volume > avg * thresholds.volumeSpikeMultiple) {
        found.push({
          rule: 'volume_spike', severity: 'INFO', date: bar.date,
          detail: { volume: bar.volume, average: avg, multiple: bar.volume / avg },
        })
      }
    }

    if (prev !== undefined && identical(bar, prev)) {
      repeatRun++
      if (repeatRun >= thresholds.staleRepeatDays) {
        found.push({
          rule: 'stale_repeat', severity: 'WARNING', date: bar.date,
          detail: { consecutiveIdenticalDays: repeatRun },
        })
      }
    } else {
      repeatRun = 1
    }
  }

  return found
}

function identical(a: RawBar, b: RawBar): boolean {
  return a.open === b.open && a.high === b.high && a.low === b.low
    && a.close === b.close && a.volume === b.volume
}

/** A run must not proceed while any BLOCKING anomaly is unacknowledged. */
export function hasBlocking(anomalies: readonly Anomaly[]): boolean {
  return anomalies.some((a) => a.severity === 'BLOCKING')
}

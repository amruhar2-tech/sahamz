import { Delta } from '../components/Delta.js'
import { EvidenceBadge } from '../components/EvidenceBadge.js'
import { Probability } from '../components/Probability.js'
import { ConditionalDisclosure, type MeasuredSkill } from '../components/ConditionalDisclosure.js'
import { PriceChart, type ChartBar } from '../components/PriceChart.js'
import type { EvidenceLevel, NEffUnit } from '../index.js'
import { count, percent } from '../format.js'

/**
 * The stock detail page (`UI-004`). `PRD.md §5.2`, `DESIGN_SYSTEM.md §4` and `§9`.
 *
 * THE SECTION ORDER IS FIXED AND IT IS THE PRODUCT'S ARGUMENT, not a layout preference.
 * `PRD.md §5.2`: "It descends from answer to evidence to audit."
 *
 *   1 IDENTITY      who, what it costs, how fresh
 *   2 ANSWER        the base rate — the published claim (ADR-018)
 *   3 DISTRIBUTION  what happened over all eligible windows
 *   4 HONESTY       the conditional engine, disclosed as a measured negative
 *   5 WHY           which features matched
 *   6 CHART         candles and overlays, split_adj throughout (ADR-021)
 *   7 EPISODES      the analogue episodes, grouped
 *   8 LEVELS        historical support and resistance
 *   9 TECHNICAL     collapsed: raw indicators, versions, params
 *
 * Sections 4 through 9 are placed here as ordered landmarks and filled by `UI-005`,
 * `UI-006` and `UI-007`. They render no numbers in the meantime — a placeholder is where
 * "demo data that looks real" gets added casually.
 *
 * SECTIONS 1-3 MUST FIT ABOVE THE FOLD AT 1440x900 (`PRD.md §5.2`), which is a measured
 * criterion — see `fold.test.ts`. That constraint is why section 2 is a single
 * `<Probability>` block and not a row of cards: the answer, its interval and its evidence
 * have to be readable without scrolling, and everything competing for that space is
 * pushed below.
 */

export interface StockHeader {
  readonly ticker: string
  readonly name: string
  readonly currency: string
  readonly status: string
  readonly quote?: {
    readonly price: number
    readonly changePercent: number
    readonly asOf: string
    readonly source: string
    readonly marketState: string
  }
  readonly lastBar?: string
  readonly barCount: number
}

interface CellProbability {
  readonly value: number
  readonly ci: { readonly low: number; readonly high: number }
  readonly sampleSize: number
  readonly effectiveSampleSize: number
}

export interface Analysis {
  readonly ticker: string
  readonly asOf: string
  readonly signal: {
    readonly basis: 'base_rate'
    readonly probabilities: {
      readonly touch: CellProbability
      readonly endAbove: CellProbability
    }
    readonly nEffUnit: NEffUnit
    readonly evidence: EvidenceLevel
  }
  readonly distribution: {
    readonly horizonDays: number
    readonly buckets: readonly { key: string; probability: number; count: number }[]
  }
  /** Absent when the conditional surface is below the evidence gate (`API.md §4`). */
  readonly conditional?: {
    readonly basis: 'conditional'
    readonly probability: {
      readonly value: number
      readonly sampleSize: number
      readonly effectiveSampleSize: number
    }
    readonly edge: { readonly value: number; readonly vsBaseRate: number }
    readonly measuredSkill?: MeasuredSkill
  }
  /** Grouped by episode, never by day (`API.md §4`). Used for the axis ticks. */
  readonly episodes?: readonly { readonly startDate: string; readonly endDate: string }[]
  readonly honesty: {
    /** Absent when the backtest has no curve for this cell. */
    readonly calibration?: {
      readonly basis: 'conditional'
      readonly bucket: string
      readonly predicted: number
      readonly observed: number
      readonly n: number
    }
    readonly sampleQuality: {
      readonly sampleSize: number
      readonly effectiveSampleSize: number
      readonly unit: NEffUnit
      readonly evidence: EvidenceLevel
    }
  }
}

export interface Bars {
  readonly basis: 'split_adj' | 'raw'
  readonly bars: readonly ChartBar[]
  readonly barsPerPoint: number
  readonly sourceBars: number
  readonly overlays?: {
    readonly sma20: readonly (number | null)[]
    readonly sma50: readonly (number | null)[]
    readonly sma200: readonly (number | null)[]
  }
}

export interface StockDetailProps {
  readonly header: StockHeader
  readonly analysis: Analysis
  /** Absent while the chart request is still in flight; the section says so. */
  readonly bars?: Bars | undefined
  /** Episode start dates, marked as ticks on the time axis (`DESIGN_SYSTEM.md §6`). */
  readonly analogueDates?: readonly string[]
  /** The cell being asked about. `API.md §4`'s defaults unless the reader changes them. */
  readonly target: number
  readonly horizonDays: number
}

/** The nine sections, in order. Exported so the order is testable as data. */
export const SECTIONS: readonly { id: string; heading: string; task: string | null }[] =
  Object.freeze([
    { id: 'identity', heading: 'Identitas', task: null },
    { id: 'answer', heading: 'Jawaban', task: null },
    { id: 'distribution', heading: 'Distribusi', task: null },
    { id: 'honesty', heading: 'Baris kejujuran', task: null },
    { id: 'why', heading: 'Mengapa cocok', task: 'UI-007' },
    { id: 'chart', heading: 'Grafik', task: null },
    { id: 'episodes', heading: 'Episode serupa', task: 'UI-007' },
    { id: 'levels', heading: 'Level historis', task: 'UI-007' },
    { id: 'technical', heading: 'Teknis', task: 'UI-007' },
  ])

export function StockDetail(
  { header, analysis, bars, analogueDates = [], target, horizonDays }: StockDetailProps,
): React.JSX.Element {
  const { touch, endAbove } = analysis.signal.probabilities

  return (
    <article>
      {/* 1 — IDENTITY */}
      <section id="identity" aria-labelledby="identity-h">
        <h1 id="identity-h" className="text-md text-text-primary">
          <span className="font-num">{header.ticker}</span>{' '}
          <span className="text-text-secondary">{header.name}</span>
        </h1>
        <p className="mt-1 flex items-baseline gap-3">
          <span className="font-num text-xl tabular-nums text-text-primary">
            {header.quote === undefined ? '—' : count(Math.round(header.quote.price * 100) / 100)}
          </span>
          {header.quote === undefined ? null : (
            <Delta value={header.quote.changePercent} label={`Perubahan ${header.ticker}`} />
          )}
          <span className="font-num text-xs text-text-muted">{header.currency}</span>
        </p>
        {/*
          NOT A LIVE QUOTE, AND IT SAYS SO. `PRD.md §2` promises a delayed quote badged
          DELAYED; no quote feed exists (`PROD-003`), so `API-003` serves the last close
          labelled `eod_close` and this states that rather than borrowing a badge that
          would claim a feed we do not have.
        */}
        <p className="mt-1 font-num text-xs text-text-muted">
          Penutupan {header.quote?.asOf ?? header.lastBar ?? '—'} · bukan harga langsung
        </p>
      </section>

      {/* 2 — ANSWER. The published claim (ADR-018): the base rate, not the analogues. */}
      <section id="answer" aria-labelledby="answer-h" className="mt-6 border-t border-border pt-4">
        <h2 id="answer-h" className="sr-only">Jawaban</h2>
        <div className="flex flex-wrap gap-8">
          <Probability
            value={touch.value} target={target} metric="touch" horizonDays={horizonDays}
            sampleSize={touch.sampleSize} effectiveSampleSize={touch.effectiveSampleSize}
            nEffUnit={analysis.signal.nEffUnit} ci={touch.ci}
            evidence={analysis.signal.evidence}
          />
          {/*
            BOTH METRICS, ALWAYS (`METHODOLOGY.md §5.1`). Touch and ending are different
            questions with different answers, and showing only the larger one — touch
            dominates by construction — would overstate the result every time.
          */}
          <Probability
            value={endAbove.value} target={target} metric="end_above" horizonDays={horizonDays}
            sampleSize={endAbove.sampleSize} effectiveSampleSize={endAbove.effectiveSampleSize}
            nEffUnit={analysis.signal.nEffUnit} ci={endAbove.ci}
            evidence={analysis.signal.evidence}
          />
        </div>
      </section>

      {/* 3 — DISTRIBUTION */}
      <section id="distribution" aria-labelledby="distribution-h" className="mt-6 border-t border-border pt-4">
        <h2 id="distribution-h" className="text-xs uppercase tracking-wide text-text-muted">
          Distribusi · {count(analysis.distribution.horizonDays)} hari bursa
        </h2>
        <ul className="mt-2 flex flex-wrap gap-8">
          {analysis.distribution.buckets.map((bucket) => (
            <li key={bucket.key}>
              <p className="font-num text-md tabular-nums text-text-primary">
                {(bucket.probability * 100).toFixed(1).replace('.', ',')}%
              </p>
              <p className="text-xs text-text-secondary">{BUCKET_LABEL[bucket.key] ?? bucket.key}</p>
              <p className="font-num text-xs text-text-muted">{count(bucket.count)} jendela</p>
            </li>
          ))}
        </ul>
      </section>

      {/*
        4 — HONESTY ROW. The conditional engine disclosed as the measured negative it is
        (`ADR-012`, `ADR-018`), how the model behaved where it said this much, and how
        much evidence the published claim rests on.

        Below the fold by design — `PRD.md §5.2` descends answer, evidence, audit — and
        `fold.test.ts` measures that it stays there.
      */}
      <section id="honesty" aria-labelledby="honesty-h" className="mt-6 border-t border-border pt-4">
        <h2 id="honesty-h" className="text-xs uppercase tracking-wide text-text-muted">
          Baris kejujuran
        </h2>
        <div className="mt-2 flex flex-wrap gap-8">
          {analysis.conditional === undefined ? (
            <p className="text-xs text-text-muted">
              Angka kondisional ditahan: buktinya di bawah ambang (METHODOLOGY.md §7).
            </p>
          ) : (
            <ConditionalDisclosure
              probability={analysis.conditional.probability}
              edge={analysis.conditional.edge}
              measuredSkill={analysis.conditional.measuredSkill}
            />
          )}

          <Calibration calibration={analysis.honesty.calibration} />

          <div className="font-ui">
            <p className="text-xs uppercase tracking-wide text-text-muted">Kualitas sampel</p>
            <p className="font-num text-base tabular-nums text-text-secondary">
              {count(analysis.honesty.sampleQuality.effectiveSampleSize)}{' '}
              {analysis.honesty.sampleQuality.unit === 'disjoint_window'
                ? 'jendela independen' : 'episode independen'}
            </p>
            <p className="font-num text-xs text-text-muted">
              dari {count(analysis.honesty.sampleQuality.sampleSize)} hari layak
            </p>
            <p className="mt-1">
              <EvidenceBadge evidence={analysis.honesty.sampleQuality.evidence} />
            </p>
          </div>
        </div>
      </section>

      {/* 5 — WHY. Filled by UI-007. */}
      <section id="why" aria-labelledby="why-h" className="mt-6 border-t border-border pt-4">
        <h2 id="why-h" className="text-xs uppercase tracking-wide text-text-muted">Mengapa cocok</h2>
        <p className="mt-1 font-num text-xs text-text-muted">Belum dibangun — UI-007.</p>
      </section>

      {/*
        6 — CHART. `split_adj` throughout (`ADR-021`): candles, volume and overlays are
        all one basis, because an SMA200 computed on the adjusted series drawn over raw
        candles sits at five per cent of their height.
      */}
      <section id="chart" aria-labelledby="chart-h" className="mt-6 border-t border-border pt-4">
        <h2 id="chart-h" className="text-xs uppercase tracking-wide text-text-muted">
          Grafik · {bars === undefined ? 'memuat' : `${count(bars.sourceBars)} bar`}
          {bars !== undefined && bars.barsPerPoint > 1
            ? ` · ${count(bars.barsPerPoint)} hari per titik`
            : ''}
        </h2>
        {bars === undefined
          ? <p role="status" className="mt-1 text-xs text-text-muted">Memuat grafik…</p>
          : (
            <div className="mt-2">
              <PriceChart
                ticker={header.ticker}
                bars={bars.bars}
                basis={bars.basis}
                overlays={bars.overlays}
                analogueDates={analogueDates}
              />
            </div>
          )}
      </section>

      {/* 7-9 — placed in order, filled by UI-007. No numbers until then. */}
      {SECTIONS.filter((s) => s.task !== null && s.id !== 'why').map((section) => (
        <section
          key={section.id}
          id={section.id}
          aria-labelledby={`${section.id}-h`}
          className="mt-6 border-t border-border pt-4"
        >
          <h2 id={`${section.id}-h`} className="text-xs uppercase tracking-wide text-text-muted">
            {section.heading}
          </h2>
          <p className="mt-1 font-num text-xs text-text-muted">
            Belum dibangun — {section.task}.
          </p>
        </section>
      ))}
    </article>
  )
}

/**
 * How the model behaved in the band the displayed conditional figure falls in.
 *
 * IT SAYS WHOSE CALIBRATION IT IS. `API.md §4` requires `basis: "conditional"` here,
 * because the curve is the similarity engine's — the thing that was measured and found
 * monotonically overconfident (`ADR-018`: says 93%, right 81%). Shown unlabelled beside
 * the published base rate it would attach a measurement of the retired claim to the
 * number that actually ships.
 */
function Calibration(
  { calibration }: { calibration: Analysis['honesty']['calibration'] },
): React.JSX.Element {
  if (calibration === undefined) {
    return (
      <div className="font-ui">
        <p className="text-xs uppercase tracking-wide text-text-muted">Kalibrasi</p>
        <p className="text-xs text-text-muted">Belum ada kurva untuk sel ini.</p>
      </div>
    )
  }
  return (
    <div className="font-ui">
      <p className="text-xs uppercase tracking-wide text-text-muted">
        Kalibrasi mesin kondisional
      </p>
      <p className="font-num text-base tabular-nums text-text-secondary">
        {percent(calibration.observed)}{' '}
        <span className="text-text-muted">saat model bilang {percent(calibration.predicted)}</span>
      </p>
      <p className="font-num text-xs text-text-muted">
        pita {calibration.bucket} · {count(calibration.n)} prediksi
      </p>
    </div>
  )
}

const BUCKET_LABEL: Record<string, string> = {
  up_5_plus: 'Ditutup +5% atau lebih',
  flat_5: 'Di antara −5% dan +5%',
  down_5_plus: 'Ditutup −5% atau kurang',
}

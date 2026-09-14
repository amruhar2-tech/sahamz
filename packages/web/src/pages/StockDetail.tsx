import { Delta } from '../components/Delta.js'
import { EvidenceBadge } from '../components/EvidenceBadge.js'
import { Probability, UNIT_LABEL, UNIT_TOTAL } from '../components/Probability.js'
import { ConditionalDisclosure, type MeasuredSkill } from '../components/ConditionalDisclosure.js'
import { PriceChart, type ChartBar } from '../components/PriceChart.js'
import { ReconciliationBadge, type Reconciliation } from '../components/ReconciliationBadge.js'
import { TOUCH_BLOCK } from '../components/touch.js'
import { Prose } from '../components/Prose.js'
import type { EvidenceLevel, NEffUnit } from '../index.js'
import { count, percent, price, signedPercent } from '../format.js'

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
  /** The latest reconciliation (`UI-008`). Absent if the stock was never reconciled. */
  readonly reconciliation?: Reconciliation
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
    readonly measuredSkill?: MeasuredSkill & { readonly modelVersion?: string }
  }
  /** Grouped by episode, never by day (`API.md §4`). Used for the axis ticks and §7. */
  readonly episodes?: readonly {
    readonly startDate: string
    readonly endDate: string
    readonly days: number
    readonly successRate: number
  }[]
  readonly why?: {
    readonly features: readonly {
      readonly key: string
      readonly value: number
      readonly ranked: boolean
      readonly matchQuality: number
    }[]
  }
  readonly levels?: readonly {
    readonly price: number
    readonly kind: string
    readonly touchCount: number
    readonly firstTouch: string
    readonly lastTouch: string
    readonly distancePercent: number
  }[]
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
  /** The chart request's failure, in words. The section states it instead of "loading". */
  readonly barsError?: string | undefined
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
    { id: 'distribution', heading: 'Apa yang terjadi setelahnya', task: null },
    { id: 'honesty', heading: 'Uji jujur: apakah ini membantu', task: null },
    { id: 'why', heading: 'Kenapa hari-hari itu dianggap mirip', task: null },
    { id: 'chart', heading: 'Grafik', task: null },
    { id: 'episodes', heading: 'Masa-masa yang mirip', task: null },
    { id: 'levels', heading: 'Harga yang sering disentuh', task: null },
    { id: 'technical', heading: 'Rincian teknis', task: null },
  ])

export function StockDetail(
  { header, analysis, bars, barsError, analogueDates = [], target, horizonDays }: StockDetailProps,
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
            {header.quote === undefined ? '—' : price(header.quote.price)}
          </span>{' '}
          {/* Spaces between the three, so with CSS off they do not run together (`G4` #10). */}
          {header.quote === undefined ? null : (
            <Delta value={header.quote.changePercent} label={`Perubahan ${header.ticker}`} />
          )}{' '}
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
          {/* On the existing line, so the identity block keeps its height above the fold. */}
          <ReconciliationBadge reconciliation={header.reconciliation} />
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
          Apa yang terjadi setelahnya · {count(analysis.distribution.horizonDays)} hari bursa
        </h2>
        <ul className="mt-2 flex flex-wrap gap-8">
          {analysis.distribution.buckets.map((bucket) => (
            <li key={bucket.key}>
              <p className="font-num text-md tabular-nums text-text-primary">
                {(bucket.probability * 100).toFixed(1).replace('.', ',')}%
              </p>
              <p className="text-xs text-text-secondary"><Prose>{BUCKET_LABEL[bucket.key] ?? bucket.key}</Prose></p>
              <p className="font-num text-xs text-text-muted">{count(bucket.count)} hari</p>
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
          Uji jujur: apakah ini membantu
        </h2>
        <div className="mt-2 flex flex-wrap gap-8">
          {analysis.conditional === undefined ? (
            <p className="text-xs text-text-muted">
              <Prose>Angka pembanding tidak ditampilkan: datanya terlalu sedikit (METHODOLOGY.md §7).</Prose>
            </p>
          ) : (
            <ConditionalDisclosure
              probability={analysis.conditional.probability}
              // The cell the analysis was asked about; `API.md §4`'s metric default is touch.
              target={target} metric="touch" horizonDays={horizonDays}
              edge={analysis.conditional.edge}
              measuredSkill={analysis.conditional.measuredSkill}
            />
          )}

          <Calibration calibration={analysis.honesty.calibration} />

          <div className="font-ui">
            <p className="text-xs uppercase tracking-wide text-text-muted">Seberapa banyak buktinya</p>
            <p className="font-num text-base tabular-nums text-text-secondary">
              {count(analysis.honesty.sampleQuality.effectiveSampleSize)}{' '}
              {UNIT_LABEL[analysis.honesty.sampleQuality.unit]}
            </p>
            <p className="font-num text-xs text-text-muted">
              dari {count(analysis.honesty.sampleQuality.sampleSize)}{' '}
              {UNIT_TOTAL[analysis.honesty.sampleQuality.unit]}
            </p>
            <p className="mt-1">
              <EvidenceBadge evidence={analysis.honesty.sampleQuality.evidence} />
            </p>
          </div>
        </div>
      </section>

      {/*
        5 — WHY. Which features actually matched, per `METHODOLOGY.md §3.2`:
        `matchQuality = 1 − |f(query) − mean(f(analogues))|`. It is the honest answer to
        "why", rather than an invented per-feature contribution weight — this engine has
        no weights to attribute (`ADR-008`).
      */}
      <section id="why" aria-labelledby="why-h" className="mt-6 border-t border-border pt-4">
        <h2 id="why-h" className="text-xs uppercase tracking-wide text-text-muted">
          Kenapa hari-hari itu dianggap mirip
        </h2>
        {analysis.why === undefined || analysis.why.features.length === 0 ? (
          <p className="mt-1 text-xs text-text-muted">
            Tidak ada hari mirip yang terpilih, jadi tidak ada yang bisa dijelaskan di sini.
          </p>
        ) : (
          // In its own scroll container, like every other table: without one, the levels
          // table pushed the whole page 67px sideways on a phone (`UX-005`).
          <div className="mt-2 overflow-x-auto"><table className="stack-md w-full border-collapse text-sm">
            <caption className="sr-only">
              Sepuluh fitur, nilainya pada tanggal ini, dan seberapa dekat rata-rata
              analog terhadap nilai itu.
            </caption>
            <thead>
              <tr className="border-b border-border-strong">
                <th scope="col" className="px-3 py-1 text-left text-xs uppercase tracking-wide text-text-muted">Fitur</th>
                <th scope="col" className="px-3 py-1 text-right text-xs uppercase tracking-wide text-text-muted">Nilai</th>
                <th scope="col" className="px-3 py-1 text-right text-xs uppercase tracking-wide text-text-muted">Kecocokan</th>
                <th scope="col" className="px-3 py-1 text-left text-xs uppercase tracking-wide text-text-muted">Jenis</th>
              </tr>
            </thead>
            <tbody>
              {analysis.why.features.map((feature) => (
                <tr key={feature.key} className="border-b border-border">
                  <th scope="row" className="px-3 py-1 text-left font-num text-text-secondary">
                    {feature.key}
                  </th>
                  <td data-label="Nilai" className="px-3 py-1 text-right font-num tabular-nums text-text-primary">
                    {percent(feature.value)}
                  </td>
                  <td data-label="Kecocokan" className="px-3 py-1 text-right font-num tabular-nums text-text-primary">
                    {percent(feature.matchQuality)}
                  </td>
                  {/*
                    Only seven of the ten features are point-in-time percentile ranks;
                    `fMomentum` is RSI/100 and `fPos52w` / `fBbPos` are positions within a
                    range. Saying which is which stops a scaled reading being read as a rank.
                  */}
                  <td data-label="Jenis" className="px-3 py-1 text-xs text-text-muted">
                    {feature.ranked ? 'peringkat historis' : 'skala langsung'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {/*
        6 — CHART. `split_adj` throughout (`ADR-021`): candles, volume and overlays are
        all one basis, because an SMA200 computed on the adjusted series drawn over raw
        candles sits at five per cent of their height.
      */}
      <section id="chart" aria-labelledby="chart-h" className="mt-6 border-t border-border pt-4">
        <h2 id="chart-h" className="text-xs uppercase tracking-wide text-text-muted">
          Grafik · {bars !== undefined ? `${count(bars.sourceBars)} bar` : barsError !== undefined ? 'tidak tersedia' : 'memuat'}
          {bars !== undefined && bars.barsPerPoint > 1
            ? ` · ${count(bars.barsPerPoint)} hari per titik`
            : ''}
        </h2>
        {bars === undefined && barsError !== undefined
          ? <p className="mt-1 text-xs text-text-muted">Grafik tidak dapat dimuat: {barsError}</p>
          : bars === undefined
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

      {/*
        7 — EPISODES. Grouped by episode, NEVER by day (`API.md §4`): the payload's shape
        carries the statistics, so a client cannot render 250 rows and imply 250
        independent observations. This is also the second click to the raw analogue dates
        (`UI-007`) — the watchlist row is the first.
      */}
      <section id="episodes" aria-labelledby="episodes-h" className="mt-6 border-t border-border pt-4">
        <h2 id="episodes-h" className="text-xs uppercase tracking-wide text-text-muted">
          Masa-masa yang mirip · {count(analysis.episodes?.length ?? 0)} yang terpisah
        </h2>
        {analysis.episodes === undefined || analysis.episodes.length === 0 ? (
          <p className="mt-1 text-xs text-text-muted">
            Tidak ada episode yang dipublikasikan untuk sel ini.
          </p>
        ) : (
          // In its own scroll container, like every other table: without one, the levels
          // table pushed the whole page 67px sideways on a phone (`UX-005`).
          <div className="mt-2 overflow-x-auto"><table className="stack-md w-full border-collapse text-sm">
            <caption className="sr-only">
              Setiap episode: rentang tanggalnya, berapa hari serupa di dalamnya, dan
              seberapa sering hasilnya terjadi.
            </caption>
            <thead>
              <tr className="border-b border-border-strong">
                <th scope="col" className="px-3 py-1 text-left text-xs uppercase tracking-wide text-text-muted">Mulai</th>
                <th scope="col" className="px-3 py-1 text-left text-xs uppercase tracking-wide text-text-muted">Selesai</th>
                <th scope="col" className="px-3 py-1 text-right text-xs uppercase tracking-wide text-text-muted">Hari</th>
                <th scope="col" className="px-3 py-1 text-right text-xs uppercase tracking-wide text-text-muted">Tercapai</th>
              </tr>
            </thead>
            <tbody>
              {analysis.episodes.map((episode) => (
                <tr key={episode.startDate} className="border-b border-border">
                  <th scope="row" className="px-3 py-1 text-left font-num text-text-primary">
                    {episode.startDate}
                  </th>
                  <td data-label="Selesai" className="px-3 py-1 font-num text-text-secondary">{episode.endDate}</td>
                  <td data-label="Hari" className="px-3 py-1 text-right font-num tabular-nums text-text-secondary">
                    {count(episode.days)}
                  </td>
                  <td data-label="Tercapai" className="px-3 py-1 text-right font-num tabular-nums text-text-primary">
                    {percent(episode.successRate)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {/*
        8 — LEVELS. `PRD.md §4.2`: observations only. A price, how many times the stock
        stopped near it, and when. **No entry zone, no target, no stop-loss, no R:R** —
        `ADR-011` kept the information and dropped the instruction, and the column headings
        here are the load-bearing part of that.
      */}
      <section id="levels" aria-labelledby="levels-h" className="mt-6 border-t border-border pt-4">
        <h2 id="levels-h" className="text-xs uppercase tracking-wide text-text-muted">
          Harga yang sering disentuh · {count(analysis.levels?.length ?? 0)}
        </h2>
        {analysis.levels === undefined || analysis.levels.length === 0 ? (
          <p className="mt-1 text-xs text-text-muted">Belum ada level tersimpan.</p>
        ) : (
          // In its own scroll container, like every other table: without one, the levels
          // table pushed the whole page 67px sideways on a phone (`UX-005`).
          <div className="mt-2 overflow-x-auto"><table className="stack-md w-full border-collapse text-sm">
            <caption className="sr-only">
              Harga tempat saham ini pernah berhenti, jumlah sentuhan, dan jaraknya dari
              harga sekarang. Ini pengamatan, bukan saran.
            </caption>
            <thead>
              <tr className="border-b border-border-strong">
                <th scope="col" className="px-3 py-1 text-right text-xs uppercase tracking-wide text-text-muted">Harga</th>
                <th scope="col" className="px-3 py-1 text-left text-xs uppercase tracking-wide text-text-muted">Posisi</th>
                <th scope="col" className="px-3 py-1 text-right text-xs uppercase tracking-wide text-text-muted">Sentuhan</th>
                <th scope="col" className="px-3 py-1 text-left text-xs uppercase tracking-wide text-text-muted">Pertama</th>
                <th scope="col" className="px-3 py-1 text-left text-xs uppercase tracking-wide text-text-muted">Terakhir</th>
                <th scope="col" className="px-3 py-1 text-right text-xs uppercase tracking-wide text-text-muted">Jarak</th>
              </tr>
            </thead>
            <tbody>
              {analysis.levels.map((level) => (
                <tr key={`${level.kind}-${level.price}`} className="border-b border-border">
                  <th scope="row" className="px-3 py-1 text-right font-num tabular-nums text-text-primary">
                    {price(level.price)}
                  </th>
                  <td data-label="Posisi" className="px-3 py-1 text-xs text-text-secondary">
                    {level.kind === 'support' ? 'di bawah harga' : 'di atas harga'}
                  </td>
                  <td data-label="Sentuhan" className="px-3 py-1 text-right font-num tabular-nums text-text-secondary">
                    {count(level.touchCount)}
                  </td>
                  <td data-label="Pertama" className="px-3 py-1 font-num text-xs text-text-muted">{level.firstTouch}</td>
                  <td data-label="Terakhir" className="px-3 py-1 font-num text-xs text-text-muted">{level.lastTouch}</td>
                  <td data-label="Jarak" className="px-3 py-1 text-right font-num tabular-nums text-text-secondary">
                    {signedPercent(level.distancePercent, 1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {/*
        9 — TECHNICAL, COLLAPSED BY DEFAULT (`PRD.md §5.2`, `UI-007`). A native
        `<details>`: keyboard operable, announced as a disclosure, and works with CSS
        disabled — none of which a div with an onClick gives you.
      */}
      <section id="technical" aria-labelledby="technical-h" className="mt-6 border-t border-border pt-4">
        <h2 id="technical-h" className="sr-only">Teknis</h2>
        <details>
          <summary className={`${TOUCH_BLOCK} cursor-pointer text-xs uppercase tracking-wide text-text-muted`}>
            Teknis · versi model, parameter, dan angka mentah
          </summary>
          <dl className="mt-2 grid grid-cols-2 gap-1 text-xs">
            <dt className="text-text-muted">Tanggal analisis</dt>
            <dd className="font-num text-text-secondary">{analysis.asOf}</dd>
            <dt className="text-text-muted">Dasar angka</dt>
            <dd className="font-num text-text-secondary">{analysis.signal.basis}</dd>
            <dt className="text-text-muted">Satuan n_eff</dt>
            <dd className="font-num text-text-secondary">{analysis.signal.nEffUnit}</dd>
            <dt className="text-text-muted">Hari layak</dt>
            <dd className="font-num tabular-nums text-text-secondary">
              {count(analysis.honesty.sampleQuality.sampleSize)}
            </dd>
            <dt className="text-text-muted">Jendela independen</dt>
            <dd className="font-num tabular-nums text-text-secondary">
              {count(analysis.honesty.sampleQuality.effectiveSampleSize)}
            </dd>
            {analysis.conditional?.measuredSkill === undefined ? null : (
              <>
                <dt className="text-text-muted">Versi model</dt>
                <dd className="font-num text-text-secondary">
                  {analysis.conditional.measuredSkill.modelVersion ?? '—'}
                </dd>
              </>
            )}
          </dl>
        </details>
      </section>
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

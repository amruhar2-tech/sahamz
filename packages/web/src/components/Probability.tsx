import { EvidenceBadge, type EvidenceLevel } from './EvidenceBadge.js'
import { count, percent, target as formatTarget } from '../format.js'

/**
 * `<Probability>` — every probability, everywhere. `DESIGN_SYSTEM.md §5`, `PRD.md §6`
 * rule 1, `README.md`'s second overriding rule.
 *
 *     PERNAH MENYENTUH +5%                         what, including the target
 *     78,3%                                        --text-lg, mono
 *     dalam 30 hari bursa                          horizon. Never separated from it.
 *     [====|===========]                           the interval, as width
 *     Rentang 95%: 72,3% - 83,3%                   --text-xs, --text-muted
 *     6.419 jendela · 213 independen · Bukti kuat  n, n_eff, badge
 *
 * **EVERY PROP IS REQUIRED, SO A BARE PERCENTAGE IS UNREPRESENTABLE.** Omitting
 * `horizonDays`, `effectiveSampleSize`, `nEffUnit` or `ci` is a TypeScript error, not a
 * worse-looking component. `PRD.md §6` rule 1 says "there is no way to render a bare
 * percentage", and this is that sentence expressed as a type: `78%` is not a claim,
 * `78% to touch +5% within 30 trading days, 213 independent windows, 95% CI 72,3–83,3%`
 * is one.
 *
 * **`nEffUnit` IS REQUIRED BECAUSE `n_eff` MEANS TWO THINGS** (`ADR-020`). A base rate
 * counts disjoint windows `⌊N/H⌋`; the conditional figure counts episodes
 * (`METHODOLOGY.md §5.2`). Both are `n_eff`, neither is the day count, and a reader must
 * never have to guess which one a number is — so the component renders the word rather
 * than letting the caller pick it.
 *
 * **AT `INSUFFICIENT`, NO PERCENTAGE REACHES THE DOM.** Not hidden, not greyed, not
 * `aria-hidden` — the branch that renders a number is not taken, so there is no number in
 * the tree to find with a devtools search, a text selection or a screen reader
 * (`METHODOLOGY.md §7`: "suppression is not a styling state"). The sample sizes stay,
 * because §7 also says to show the count and stop.
 */

export type NEffUnit = 'disjoint_window' | 'episode'
export type Metric = 'touch' | 'end_above'

export interface Interval {
  readonly low: number
  readonly high: number
}

export interface ProbabilityProps {
  /** A fraction. Rendered only above the evidence gate — see the header. */
  readonly value: number
  /** `0.05` → `+5%`. Part of the claim: a probability with no target is not one. */
  readonly target: number
  readonly metric: Metric
  /** Trading days. Never rendered apart from the number (`PRD.md §6` rule 1). */
  readonly horizonDays: number
  /** Matching days. Shown beside `n_eff` because the gap between them is informative. */
  readonly sampleSize: number
  /** Independent observations. Every interval in this product is computed on THIS. */
  readonly effectiveSampleSize: number
  /** Which count `effectiveSampleSize` is. Required — see the header. */
  readonly nEffUnit: NEffUnit
  readonly ci: Interval
  readonly evidence: EvidenceLevel
}

/** Past tense, always. See the header and `PRD.md §1`. */
const METRIC_LABEL: Record<Metric, string> = {
  touch: 'Pernah menyentuh',
  end_above: 'Pernah ditutup di',
}

/**
 * The unit, in the words the reader uses (`UX-007`, `ADR-024`).
 *
 * It was `jendela independen` / `episode independen`, which is `METHODOLOGY.md §5.2`'s
 * own vocabulary read out loud. The first real reader could not read it, and "independen"
 * is the load-bearing word — it is what separates 6.418 days from 213 pieces of evidence.
 * A term nobody understands is not carrying the meaning it was chosen to carry.
 *
 * `PRD.md §6` rule 7 is untouched: the unit is still NAMED on every figure, and the two
 * units still read differently, which is the whole reason `nEffUnit` is a required prop.
 * `/methodology` §5.2 carries both spellings so a reader moving between them is not lost.
 *
 * EXPORTED, because `StockDetail`'s sample-quality box names the SAME `n_eff` a few
 * hundred pixels below `<Probability>` renders it, and it used to spell the words out
 * again. On one screen that read as "213 periode terpisah" above and "213 jendela
 * independen" below — two names for one number, which is the confusion `UX-007` exists to
 * remove. Import these; do not retype them.
 */
export const UNIT_LABEL: Record<NEffUnit, string> = {
  disjoint_window: 'periode terpisah',
  episode: 'masa serupa yang terpisah',
}

export const UNIT_TOTAL: Record<NEffUnit, string> = {
  disjoint_window: 'hari yang dihitung',
  episode: 'hari yang mirip',
}

export function Probability(props: ProbabilityProps): React.JSX.Element {
  const { target, metric, horizonDays, sampleSize, effectiveSampleSize, nEffUnit, evidence } = props
  const heading = `${METRIC_LABEL[metric]} ${formatTarget(target)}`
  // Counts in the number font, their words in the UI font (`DESIGN_SYSTEM.md §3`, `G4`).
  const sample = (
    <>
      <span className="font-num tabular-nums">{count(sampleSize)}</span> {UNIT_TOTAL[nEffUnit]} ·{' '}
      <span className="font-num tabular-nums">{count(effectiveSampleSize)}</span> {UNIT_LABEL[nEffUnit]}
    </>
  )

  if (evidence === 'INSUFFICIENT') {
    // The suppressed branch is BUILT WITHOUT the number, not built with it and hidden.
    // `props.value` and `props.ci` are simply not read here.
    return (
      <div className="font-ui">
        <p className="text-xs uppercase tracking-wide text-text-muted">{heading}</p>
        <p className="text-base text-text-secondary">
          Datanya terlalu sedikit untuk menyebut angka, jadi tidak ada angka yang ditampilkan.
        </p>
        <p className="text-xs text-text-muted">
          {sample} · <EvidenceBadge evidence={evidence} />
        </p>
      </div>
    )
  }

  return (
    <div className="font-ui">
      <p className="text-xs uppercase tracking-wide text-text-muted">{heading}</p>
      <p className="font-num text-lg tabular-nums text-text-primary">{percent(props.value)}</p>
      <p className="text-sm text-text-secondary">
        dalam <span className="font-num tabular-nums">{count(horizonDays)}</span> hari bursa
      </p>
      {/*
        The same number said the way a person says it (`UX-007`). It is a RESTATEMENT, not
        a second figure: it is computed from `value` in this line, so it cannot disagree
        with the percentage above it — there is no second source for it to drift from.

        NOT `aria-hidden`. It would be the obvious call, since a screen reader has already
        read the percentage — but the reader this exists for is a beginner, and "kira-kira
        78 dari 100 kali" is the clearer half of the sentence, not a decorative echo of it.
        Hiding the plain wording from the readers who cannot see the layout would leave
        exactly the people with the least context holding only the percentage.

        `PRD.md §6` rule 1 is untouched — the percentage, the horizon, the interval and the
        sample sizes are all still here, rendered by this component. Nothing is replaced.
      */}
      <p className="text-sm text-text-secondary">
        kira-kira <span className="font-num tabular-nums">{Math.round(props.value * 100)}</span> dari{' '}
        <span className="font-num tabular-nums">100</span> kali
      </p>
      <IntervalBand value={props.value} ci={props.ci} />
      {/*
        The interval, led by what it MEANS rather than by its name. It was
        `Rentang 95%: 72,3% – 83,3%`, and the first real reader did not know what a
        rentang was, so the most important qualification on the headline read as decoration.

        NOT "kemungkinan besar antara …", which reads as a statement about what will
        happen. `components.test.tsx` bans that word in this component and the ban is
        right: this product describes the past (`PRD.md §1`), and the interval is a
        statement about how precise THIS MEASUREMENT is, not about a future price. The
        name stays in brackets so the technical reader still sees which interval it is.
      */}
      <p className="text-xs text-text-muted">
        Hitungannya belum persis: angkanya ada di antara{' '}
        <span className="font-num tabular-nums">{percent(props.ci.low)}</span> dan{' '}
        <span className="font-num tabular-nums">{percent(props.ci.high)}</span>{' '}
        (rentang <span className="font-num">95%</span>)
      </p>
      <p className="text-xs text-text-muted">
        {sample} · <EvidenceBadge evidence={evidence} />
      </p>
    </div>
  )
}

/**
 * The same claim, as TABLE CELLS (`UI-003`). `PRD.md §5.1`.
 *
 * The watchlist row is `… · P(target|horizon) · CI · n_eff · evidence badge`, which is
 * four columns rather than the stacked block above — a twelve-row table of stacked blocks
 * is not a table. But `PRD.md §6` rule 1 says every probability renders through
 * `<Probability>`, and a `<td>{percent(x)}</td>` written by hand in the page would be
 * exactly the bare percentage the rule exists to prevent.
 *
 * So this takes **the same `ProbabilityProps`** — not a subset, not a widened variant —
 * and the type-level guarantee is therefore identical: a caller who has not got the
 * horizon, the effective sample size, its unit and the interval cannot render a number in
 * a cell either. One props type, two layouts.
 *
 * At `INSUFFICIENT` the probability and interval cells carry an em dash and the number is
 * never built, on the same rule as the block (`METHODOLOGY.md §7`). The counts stay,
 * because §7 says to show the count and stop.
 */
export function ProbabilityCells(props: ProbabilityProps): React.JSX.Element {
  const { target, metric, horizonDays, effectiveSampleSize, nEffUnit, evidence } = props
  // The labels a stacked phone row shows beside each value (`UX-005`). The first one says
  // the whole claim — what, how far, how long — because on a phone there is no column
  // header above it to say so.
  // Worded exactly as the column header above it (`UI-003`), because below 768px this
  // label REPLACES that header (`app.css`) — and two spellings of one column is how a
  // reader ends up believing the phone and the desktop are showing different things.
  const claim = `${METRIC_LABEL[metric]} ${formatTarget(target)} dalam ${count(horizonDays)} hari`
  if (evidence === 'INSUFFICIENT') {
    return (
      <>
        <td data-label={claim} className="px-3 py-2 text-right font-num text-text-muted">—</td>
        <td data-label="Kisaran angkanya" className="px-3 py-2 text-right font-num text-text-muted">—</td>
        <td data-label={UNIT_LABEL[nEffUnit]} className="px-3 py-2 text-right font-num tabular-nums text-text-secondary">
          {count(effectiveSampleSize)}
        </td>
        <td data-label="Bukti" className="px-3 py-2"><EvidenceBadge evidence={evidence} /></td>
      </>
    )
  }
  return (
    <>
      <td data-label={claim} className="px-3 py-2 text-right font-num tabular-nums text-text-primary">
        {percent(props.value)}
      </td>
      <td data-label="Kisaran angkanya" className="px-3 py-2 text-right font-num tabular-nums text-text-muted">
        {percent(props.ci.low)}–{percent(props.ci.high)}
      </td>
      <td
        data-label={UNIT_LABEL[nEffUnit]}
        className="px-3 py-2 text-right font-num tabular-nums text-text-secondary"
        title={UNIT_LABEL[nEffUnit]}
      >
        {count(effectiveSampleSize)}
      </td>
      <td data-label="Bukti" className="px-3 py-2"><EvidenceBadge evidence={evidence} /></td>
    </>
  )
}

/**
 * The interval as a thin horizontal band with a tick at the point estimate
 * (`DESIGN_SYSTEM.md §5`).
 *
 * **The width IS the honest visual**: a wide band should look uncertain at a glance,
 * before any number is read. That is the whole reason it exists — the numbers are already
 * on the line below, and a reader who skips them still learns how much the estimate is
 * worth.
 *
 * Drawn on a `[0,1]` axis, NOT scaled to the interval's own extent. A band normalised to
 * its own width would make every interval look the same size, which inverts the point:
 * `48,7–76,9%` and `72,3–83,3%` must be visibly different, and they are only different
 * against a fixed scale.
 *
 * `aria-hidden` because it carries nothing the sentence beside it does not already say,
 * and a screen reader reading a decorative bar's geometry is noise.
 */
function IntervalBand({ value, ci }: { value: number; ci: Interval }): React.JSX.Element {
  const left = Math.max(0, Math.min(1, ci.low))
  const right = Math.max(0, Math.min(1, ci.high))
  const tick = Math.max(0, Math.min(1, value))
  return (
    <div aria-hidden="true" className="relative my-1 h-1 w-full bg-surface-raised">
      <div
        className="absolute h-1 bg-border-interactive"
        style={{ left: `${left * 100}%`, width: `${Math.max(0, right - left) * 100}%` }}
      />
      <div
        className="absolute h-1 w-px bg-text-primary"
        style={{ left: `${tick * 100}%` }}
      />
    </div>
  )
}

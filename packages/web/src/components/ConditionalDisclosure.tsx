import { count, percent, points, signedPercent, target as formatTarget } from '../format.js'

/**
 * `<ConditionalDisclosure>` — the demoted engine (`UI-005`). `DESIGN_SYSTEM.md §5`,
 * `PRD.md §5.2` section 4, `ADR-012`, `ADR-018`.
 *
 * The conditional figure, its edge against the published base rate, and the MEASURED
 * SKILL of that edge. It renders only below the fold on the detail page and never on the
 * dashboard (`PRD.md §6` rule 6).
 *
 * THIS BLOCK IS WHY `ADR-012` STILL HOLDS AFTER `ADR-018`. `ADR-012` made edge a shipped,
 * prominent, undroppable feature — "this number is allowed to be bad, it is not allowed to
 * be hidden". `ADR-018` then made the base rate the published claim, so edge points the
 * other way: it is now the conditional engine being measured against what ships, and this
 * is where that measurement is shown.
 *
 * IT NAMES ITS OWN TARGET AND HORIZON (`G4`). `PRD.md §6` rule 1: a probability never
 * appears without its horizon. The first version leaned on the answer above it to say "touch
 * +5% within 30 days", which a reader scrolling to this block does not see. `target`,
 * `metric` and `horizonDays` are required props, so the block cannot be rendered without them.
 *
 * `<Delta>` IS NOT USED FOR THE EDGE, and this is the one place in the product a signed
 * number does not go through it. `<Delta>` owns `--up` / `--down` because they mean *the
 * price moved that way*. A negative edge is not a price falling — it means this
 * conditioning does not work — and colouring it red would read as a bearish signal about
 * the stock. The edge renders in `--text-secondary` with an explicit sign.
 *
 * SKILL RENDERS BESIDE EDGE, NEVER EDGE ALONE (`METHODOLOGY.md §10`). Edge is a first
 * moment and skill a second: they disagree in sign on 9 of 15 eras, and skill is the
 * honest one. The engine deviates from the base rate in both directions, averaging to
 * nearly nothing, while the deviations carry no information about the outcome — so an
 * edge of about zero shown alone reads as "no effect" when the measured answer is worse
 * than that.
 *
 * QUIETER THAN THE HEADLINE, DELIBERATELY: `--text-base` and not `--text-lg`, no accent
 * colour on the number. It is a disclosure, not a competing answer, and a layout where
 * the reader has to work out which of two percentages is the claim has reintroduced
 * exactly what `ADR-018` retired.
 */

export interface MeasuredSkill {
  readonly brierSkillScore: number
  readonly n: number
  readonly verdict: 'no_skill' | 'positive_skill'
}

export interface ConditionalDisclosureProps {
  readonly probability: {
    readonly value: number
    readonly sampleSize: number
    readonly effectiveSampleSize: number
  }
  /** The cell the figure is about — required, see the header. */
  readonly target: number
  readonly metric: 'touch' | 'end_above'
  readonly horizonDays: number
  readonly edge: { readonly value: number; readonly vsBaseRate: number }
  /** Absent when the backtest has no row for this cell. Never invented (`PRD.md` rule 1). */
  readonly measuredSkill?: MeasuredSkill | undefined
}

/** Past tense, as `<Probability>` says it. */
const METRIC_LABEL = { touch: 'pernah menyentuh', end_above: 'pernah ditutup di' } as const

export function ConditionalDisclosure(
  { probability, target, metric, horizonDays, edge, measuredSkill }: ConditionalDisclosureProps,
): React.JSX.Element {
  return (
    <div className="font-ui">
      <p className="text-xs uppercase tracking-wide text-text-muted">
        Jika dikondisikan pada hari ini · {METRIC_LABEL[metric]}{' '}
        <span className="font-num">{formatTarget(target)}</span> dalam{' '}
        <span className="font-num">{count(horizonDays)}</span> hari bursa
      </p>

      {/* --text-base, not --text-lg: quieter than the answer above it. */}
      <p className="font-num text-base tabular-nums text-text-secondary">
        {percent(probability.value)}{' '}
        <span className="text-text-muted">(angka dasar: {percent(edge.vsBaseRate)})</span>
      </p>

      {/*
        Explicit sign, `--text-secondary`, and NOT `<Delta>`. See the header — a negative
        edge is not a falling price and must not be coloured like one.
      */}
      <p className="font-num text-sm tabular-nums text-text-secondary">
        selisih {points(edge.value)}
      </p>

      <p className="text-xs text-text-muted">
        <span className="font-num tabular-nums">{count(probability.sampleSize)}</span> hari serupa ·{' '}
        <span className="font-num tabular-nums">{count(probability.effectiveSampleSize)}</span> episode
      </p>

      {measuredSkill === undefined ? (
        // Absent, not zero and not "unknown skill" dressed as a number. `API.md §4`
        // omits `measuredSkill` when the run has no row for this cell.
        <p className="mt-1 text-xs text-text-muted">
          Belum ada pengukuran backtest untuk sel ini.
        </p>
      ) : (
        <p className="mt-1 text-xs text-warning">
          {/*
            SKILL IS A RATIO, EDGE IS IN POINTS, and they are formatted differently
            because they are different quantities. Brier skill is
            `1 - brier_model / brier_base_rate` — a relative improvement, so `-5,1%`.
            Edge is `p_conditional - p_base_rate`, a difference of two probabilities, so
            `-14,3 poin`. Printing skill as "poin" would invite reading it as a
            fourteen-versus-five comparison of the same thing.
          */}
          Diuji pada <span className="font-num tabular-nums">{count(measuredSkill.n)}</span> prediksi: skor{' '}
          <span className="font-num tabular-nums">
            {signedPercent(measuredSkill.brierSkillScore, 1)}
          </span>{' '}
          terhadap angka dasarnya sendiri.{' '}
          {measuredSkill.verdict === 'no_skill'
            ? 'Mengondisikan pada keadaan hari ini tidak membantu.'
            : 'Mengondisikan pada keadaan hari ini membantu pada sel ini.'}
        </p>
      )}
    </div>
  )
}

/**
 * `<EvidenceBadge>` — `DESIGN_SYSTEM.md §5`, `METHODOLOGY.md §7`, `PRD.md §6` rule 3.
 *
 *     n_eff >= 30   Bukti kuat        --text-secondary
 *     n_eff 10-29   Bukti terbatas    --warning
 *     n_eff < 10    Bukti tidak cukup --text-muted
 *
 * 11px, uppercase, 1px border, 2px radius, **no fill**. Never a pill, never a coloured
 * chip — a filled chip reads as a status light, and this is a statement about how much
 * evidence there is, not about whether something is good.
 *
 * IT TAKES THE LEVEL, NOT `n_eff`. The thresholds live in `@sahamz/core`'s
 * `evidenceLevel`, which the API has already applied — recomputing them here would be a
 * second copy of the gate, and the gate is what decides whether a number may be published
 * at all (`METHODOLOGY.md §7`). A component that could disagree with the payload about
 * the evidence level could render a badge saying "kuat" over a suppressed claim.
 */

export type EvidenceLevel = 'STRONG' | 'LIMITED' | 'INSUFFICIENT'

export interface EvidenceBadgeProps {
  readonly evidence: EvidenceLevel
}

/** Display strings live with the component only until `UX-001` adds a locale file. */
const LABEL: Record<EvidenceLevel, string> = {
  STRONG: 'Bukti kuat',
  LIMITED: 'Bukti terbatas',
  INSUFFICIENT: 'Bukti tidak cukup',
}

const TONE: Record<EvidenceLevel, string> = {
  STRONG: 'text-text-secondary border-border-strong',
  LIMITED: 'text-warning border-warning',
  INSUFFICIENT: 'text-text-muted border-border',
}

export function EvidenceBadge({ evidence }: EvidenceBadgeProps): React.JSX.Element {
  return (
    <span
      className={`inline-block border px-1 font-ui text-xs uppercase tracking-wide ${TONE[evidence]}`}
      // The badge is the accessible name of a state, not decoration: a reader who cannot
      // see the border colour still hears "Bukti terbatas".
      data-evidence={evidence}
    >
      {LABEL[evidence]}
    </span>
  )
}

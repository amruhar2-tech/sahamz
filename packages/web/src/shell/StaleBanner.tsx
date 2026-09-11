/**
 * `PRD.md §6` rule 4: **stale data is loud.**
 *
 *   "If the newest bar is older than the last expected trading close, a persistent
 *    banner states the age. Analysis still renders, dated."
 *
 * BOTH HALVES MATTER. A banner that suppressed the page would be the wrong trade — the
 * numbers are correct as of their own date and a reader who wanted last week's answer
 * still gets it. What is forbidden is showing them as if they were current.
 *
 * It is NOT DISMISSABLE. A dismissable staleness warning is a warning that is absent
 * exactly when a returning reader most needs it, and the condition it reports does not
 * go away because someone clicked.
 *
 * `role="status"` and not `role="alert"`: this is a standing condition, not an event, and
 * `alert` interrupts a screen reader mid-sentence every time the shell re-renders.
 */

export interface StaleBannerProps {
  /** `meta.stale` from any API response (`API.md §1`). */
  readonly stale: boolean
  /** `meta.dataAsOf` — the newest bar. Stated, so "old" is a date and not a feeling. */
  readonly dataAsOf: string
}

export function StaleBanner({ stale, dataAsOf }: StaleBannerProps): React.JSX.Element | null {
  if (!stale) return null
  return (
    <div
      role="status"
      className="border-b border-warning bg-surface-raised px-4 py-2 text-sm text-warning"
    >
      Data terakhir <span className="font-num">{dataAsOf}</span>. Belum ada bar baru sejak itu — angka di bawah benar untuk
      tanggal tersebut, bukan untuk hari ini.
    </div>
  )
}
